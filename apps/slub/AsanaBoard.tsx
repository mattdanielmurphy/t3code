import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { ChevronDownIcon, KanbanSquareIcon, Link2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { canOpenLinksInApp } from "../web/src/browser/browserLinkTarget";
import { openUrlInPreview, type OpenPreviewMutation } from "../web/src/browser/openFileInPreview";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { Button } from "../web/src/components/ui/button";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import { Input } from "../web/src/components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../web/src/components/ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../web/src/components/ui/sidebar";
import { Switch } from "../web/src/components/ui/switch";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { useComposerDraftStore } from "../web/src/composerDraftStore";
import { createNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { readLocalApi } from "../web/src/localApi";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../web/src/state/environments";
import { previewEnvironment } from "../web/src/state/preview";
import { environmentThreadShells } from "../web/src/state/threads";
import {
  asanaCall,
  knownLinkBases,
  refreshThreadAsana,
  requestAsanaDialog,
  setThreadAsana,
  useAsanaDialogRequest,
  useThreadAsana,
} from "./asanaStore.ts";
import { parseSlubLink, type SlubLink } from "./asanaLinks.ts";
import { promptFromCard } from "./asanaCore.ts";
import { createFirstSendLinks, mergeCardPrompt } from "./asanaPending.ts";
import { requestSelfUpdateFailure } from "./useSelfUpdate.ts";
import type { SlubAsanaResult } from "./asanaContract.ts";

const notify = (type: "error" | "success", title: string, description?: string): void => {
  toastManager.add(
    stackedThreadToast({ type, title, ...(description === undefined ? {} : { description }) }),
  );
};

const openPreview: OpenPreviewMutation = (value) =>
  runAtomCommand(appAtomRegistry, previewEnvironment.open, value, {
    reportFailure: false,
    reportDefect: false,
  });

/**
 * Opens an Asana page: in the thread's side browser pane on the desktop app, and in a new tab on
 * the web, because Asana refuses to be framed.
 */
export async function openAsanaUrl(threadRef: ScopedThreadRef, url: string): Promise<void> {
  if (canOpenLinksInApp(threadRef)) {
    const result = await openUrlInPreview({ threadRef, url, openPreview });
    if (result._tag === "Success") return;
  }
  const api = readLocalApi();
  if (api) await api.shell.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

/** The thread menu's "Open Asana board" item, which also fills the command palette. */
export async function openAsanaBoardForThread(
  threadRef: ScopedThreadRef,
  projectId: string,
): Promise<void> {
  const outcome = await asanaCall(threadRef.environmentId, { action: "state", projectId });
  if (!outcome.ok) return notify("error", "Could not reach Asana", outcome.message);
  const { boardUrl, connected } = outcome.result;
  if (!connected)
    return notify(
      "error",
      "Connect your Asana board",
      "Open Settings → Asana. This connection is separate from your assistant’s sign-in.",
    );
  if (boardUrl === null) {
    return notify("error", "No Asana board for this project", "Add one in the project's settings.");
  }
  await openAsanaUrl(threadRef, boardUrl);
}

/** The thread menu's "Open this thread's Asana card" item. */
export async function openAsanaCardForThread(
  threadRef: ScopedThreadRef,
  projectId: string,
): Promise<void> {
  const outcome = await asanaCall(threadRef.environmentId, {
    action: "state",
    projectId,
    threadId: threadRef.threadId,
  });
  if (!outcome.ok) return notify("error", "Could not reach Asana", outcome.message);
  const { link } = outcome.result;
  if (link === null) return notify("error", "This thread has no Asana card", "Link one first.");
  await openAsanaUrl(threadRef, link.url);
}

/** The thread menu's "Link Asana card…" item. */
export function openLinkAsanaCard(threadRef: ScopedThreadRef, projectId: string): void {
  requestAsanaDialog({ kind: "link", threadRef, projectId });
}

/** The "Set up Asana" menu item and header button; the project's board can be set there too. */
export function openAsanaSetup(threadRef: ScopedThreadRef | null, projectId: string | null): void {
  requestAsanaDialog({
    kind: "setup",
    project:
      threadRef === null || projectId === null
        ? null
        : { environmentId: threadRef.environmentId, id: projectId, threadId: threadRef.threadId },
  });
}

// ── Opening Slub links ──────────────────────────────────────────────────────────────────────

type LinkHandler = (link: SlubLink) => Promise<void>;
let linkHandler: LinkHandler | null = null;

/**
 * Hands a link to the app when it is a Slub thread or new-from-card link. Answers whether it took
 * the link, so the caller can fall through to its ordinary handling when it did not.
 */
export async function routeSlubLink(url: string): Promise<boolean> {
  const link = parseSlubLink(url, [...knownLinkBases]);
  if (link === null || linkHandler === null) return false;
  await linkHandler(link);
  return true;
}

type AppRouter = Parameters<typeof createNewThreadHandler>[0];

const firstSendLinks = createFirstSendLinks({
  watchThread: ({ environmentId, threadId }, onExists) =>
    appAtomRegistry.subscribe(
      environmentThreadShells.threadShellAtom({
        environmentId: environmentId as EnvironmentId,
        threadId: threadId as ThreadId,
      }),
      (shell) => {
        if (shell !== null) onExists();
      },
      { immediate: true },
    ),
  link: ({ environmentId, threadId }, card) => {
    void asanaCall(environmentId as EnvironmentId, {
      action: "link",
      threadId,
      projectId: card.projectId,
      card: card.taskGid,
    }).then((linked) => {
      if (linked.ok)
        setThreadAsana({ environmentId: environmentId as EnvironmentId, threadId }, linked.result);
      else notify("error", "The thread started, but it is not linked to the card", linked.message);
    });
  },
});

async function handleSlubLink(router: AppRouter, link: SlubLink): Promise<void> {
  if (link.kind === "update-failure") {
    requestSelfUpdateFailure();
    return;
  }
  if (link.kind === "thread") {
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: link.environmentId, threadId: link.threadId },
    });
    return;
  }
  const environmentId = readPrimaryEnvironmentId();
  if (environmentId === null) {
    return notify("error", "Could not open the card", "This computer is not connected yet.");
  }
  const outcome = await asanaCall(environmentId, { action: "card", taskGid: link.taskGid });
  if (!outcome.ok) return notify("error", "Could not open the card", outcome.message);
  const card = outcome.result.card;
  if (card === null) return notify("error", "Could not open the card", "Asana did not return it.");
  if (card.projectId === null) {
    return notify(
      "error",
      "No project uses this card's board",
      "Add the board's address to a project in its settings, then open the card again.",
    );
  }
  const prompt = promptFromCard(card);
  const opened = await createNewThreadHandler(router)(
    scopeProjectRef(environmentId, ProjectId.make(card.projectId)),
    { prompt },
  );
  if (opened === null) return notify("error", "Could not start a thread from the card");
  // The handler leaves text the user already typed alone; the card's text goes above it.
  const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
  const typed = getComposerDraft(opened.draftId)?.prompt ?? "";
  const merged = mergeCardPrompt(typed, prompt);
  if (merged !== typed) setPrompt(opened.draftId, merged);
  // The thread does not exist until the first send, so the link waits for it.
  firstSendLinks.register(
    { environmentId, threadId: opened.threadId },
    { projectId: card.projectId, taskGid: card.gid },
  );
}

/** Mounted with the desktop link coordinator. Opens threads and starts drafts from card links. */
export function useSlubLinkRouter(router: AppRouter) {
  useEffect(() => {
    const run: LinkHandler = (link) => handleSlubLink(router, link);
    linkHandler = run;
    return () => {
      if (linkHandler === run) linkHandler = null;
    };
  }, [router]);
}

// ── Thread header ───────────────────────────────────────────────────────────────────────────

/** The Board button and the card chip in a thread's header. Shows nothing until Asana is set up. */
export function AsanaThreadControls({
  threadRef,
  projectId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: string;
}) {
  const state = useThreadAsana(threadRef);
  const [busy, setBusy] = useState(false);
  const { environmentId, threadId } = threadRef;

  useEffect(() => {
    void refreshThreadAsana({ environmentId, threadId }, projectId);
  }, [environmentId, threadId, projectId]);

  if (state.status !== "ready") return null;
  const { boardUrl, link, connected } = state.result;
  if (!connected || (boardUrl === null && link === null)) {
    return (
      <SharedTooltipTrigger
        label="Set up Asana"
        side="bottom"
        render={
          <Button
            size="xs"
            variant="outline"
            type="button"
            aria-label="Set up Asana"
            className="shrink-0 @max-[720px]/thread-header:w-6 @max-[720px]/thread-header:px-0"
            onClick={() => openAsanaSetup(threadRef, projectId)}
          />
        }
      >
        <KanbanSquareIcon />
        <span className="@max-[720px]/thread-header:hidden">Asana</span>
      </SharedTooltipTrigger>
    );
  }
  const openLinkDialog = () => openLinkAsanaCard(threadRef, projectId);

  const unlink = async () => {
    setBusy(true);
    const outcome = await asanaCall(environmentId, { action: "unlink", threadId });
    setBusy(false);
    if (outcome.ok) setThreadAsana({ environmentId, threadId }, outcome.result);
    else notify("error", "Could not unlink the card", outcome.message);
  };

  return (
    <div className="flex shrink-0 items-center gap-1">
      {boardUrl === null ? null : (
        <SharedTooltipTrigger
          label="Open the Asana board"
          side="bottom"
          render={
            <Button
              size="xs"
              variant="outline"
              type="button"
              aria-label="Open the Asana board"
              className="@max-[720px]/thread-header:w-6 @max-[720px]/thread-header:px-0"
              onClick={() => void openAsanaUrl(threadRef, boardUrl)}
            />
          }
        >
          <KanbanSquareIcon />
          <span className="@max-[720px]/thread-header:hidden">Board</span>
        </SharedTooltipTrigger>
      )}
      {link === null ? (
        boardUrl === null ? null : (
          <SharedTooltipTrigger
            label="Link card"
            side="bottom"
            render={
              <Button
                size="xs"
                variant="ghost-muted"
                type="button"
                aria-label="Link card"
                className="@max-[720px]/thread-header:w-6 @max-[720px]/thread-header:px-0"
                onClick={openLinkDialog}
              />
            }
          >
            <Link2Icon className="hidden @max-[720px]/thread-header:block" />
            <span className="@max-[720px]/thread-header:hidden">Link card</span>
          </SharedTooltipTrigger>
        )
      ) : (
        <Menu>
          <SharedTooltipTrigger
            label={`Asana card: ${link.name}`}
            side="bottom"
            render={
              <MenuTrigger
                render={
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    type="button"
                    disabled={busy}
                    aria-label={`Asana card: ${link.name}`}
                    className="max-w-48 @max-[720px]/thread-header:w-6 @max-[720px]/thread-header:px-0"
                  />
                }
              />
            }
          >
            <Link2Icon className="hidden @max-[720px]/thread-header:block" />
            <span className="truncate @max-[720px]/thread-header:hidden">{link.name}</span>
            <ChevronDownIcon className="@max-[720px]/thread-header:hidden" />
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => void openAsanaUrl(threadRef, link.url)}>Open card</MenuItem>
            <MenuItem onClick={openLinkDialog}>Change card</MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => void unlink()}>Unlink</MenuItem>
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}

function LinkCardDialog({
  environmentId,
  threadId,
  projectId,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly projectId: string;
  readonly onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError(null);
    const outcome = await asanaCall(environmentId, {
      action: "link",
      threadId,
      projectId,
      card: value.trim(),
    });
    setSaving(false);
    if (!outcome.ok) return setError(outcome.message);
    setThreadAsana({ environmentId, threadId }, outcome.result);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Link an Asana card</DialogTitle>
          <DialogDescription>
            Paste the card's address from Asana. It replaces this thread's current card.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Input
            autoFocus
            aria-label="Asana card address"
            placeholder="https://app.asana.com/0/…"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter" && value.trim() !== "" && !saving) void submit();
            }}
          />
          {error === null ? null : (
            <p className="mt-2 text-destructive-foreground text-sm" role="alert">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            type="button"
            disabled={saving || value.trim() === ""}
            onClick={() => void submit()}
          >
            {saving ? "Linking…" : "Link card"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

// ── Asana dialogs, shown from the header, the thread menu and the command palette ───────────

/** Mounted once at the app root; shows whichever Asana dialog was last requested. */
export function AsanaDialogHost() {
  const request = useAsanaDialogRequest();
  const close = () => requestAsanaDialog(null);
  if (request === null) return null;
  if (request.kind === "link") {
    return (
      <LinkCardDialog
        environmentId={request.threadRef.environmentId}
        threadId={request.threadRef.threadId}
        projectId={request.projectId}
        onClose={close}
      />
    );
  }
  const { project } = request;
  return (
    <AsanaSetupDialog
      project={project}
      onClose={() => {
        close();
        // The header shows what the dialog just changed.
        if (project !== null) {
          void refreshThreadAsana(project, project.id, { force: true });
        }
      }}
    />
  );
}

function AsanaSetupDialog({
  project,
  onClose,
}: {
  readonly project: { readonly environmentId: EnvironmentId; readonly id: string } | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Asana</DialogTitle>
          <DialogDescription>
            Connect once to link threads to Asana cards. This board connection is separate from any
            tools you use in Claude.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <SlubAsanaSettings />
          {project === null ? (
            <p className="px-1 pt-3 text-muted-foreground text-xs">
              Set a project's board in Settings → Projects, or open Asana from one of its threads.
            </p>
          ) : (
            <ProjectAsanaBoardRow members={[project]} />
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Done</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The Asana entry in the Settings sidebar. */
export function AsanaSettingsItem() {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={() => openAsanaSetup(null, null)}>
          <KanbanSquareIcon />
          <span>Asana</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────

type SettingsView =
  | { readonly status: "loading" }
  | { readonly status: "unavailable"; readonly message: string }
  | { readonly status: "ready"; readonly result: SlubAsanaResult };

function useAsanaSettings(environmentId: EnvironmentId | null) {
  const [view, setView] = useState<SettingsView>({ status: "loading" });

  useEffect(() => {
    if (environmentId === null) return;
    let live = true;
    void asanaCall(environmentId, { action: "state" }).then((outcome) => {
      if (!live) return;
      setView(
        outcome.ok
          ? { status: "ready", result: outcome.result }
          : { status: "unavailable", message: outcome.message },
      );
    });
    return () => {
      live = false;
    };
  }, [environmentId]);

  return { view, setResult: (result: SlubAsanaResult) => setView({ status: "ready", result }) };
}

/** The Asana rows in Settings: token, auto-attach and the address cards use to open threads. */
export function SlubAsanaSettings() {
  const environmentId = usePrimaryEnvironmentId();
  const { view, setResult } = useAsanaSettings(environmentId);
  const [token, setToken] = useState("");
  const [linkBase, setLinkBase] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (environmentId === null) return null;
  const result = view.status === "ready" ? view.result : null;

  const run = async (input: Parameters<typeof asanaCall>[1], then?: () => void) => {
    setBusy(true);
    setError(null);
    const outcome = await asanaCall(environmentId, input);
    setBusy(false);
    if (!outcome.ok) return setError(outcome.message);
    setResult(outcome.result);
    then?.();
  };

  const status =
    view.status === "loading"
      ? "Checking…"
      : view.status === "unavailable"
        ? `Not available on this server. ${view.message}`
        : result?.tokenRejected
          ? "Asana rejected the saved token. Paste a new one."
          : result?.connected
            ? `Connected as ${result.userName ?? "your Asana account"}`
            : "Not connected";

  return (
    <>
      <SettingsRow
        title="Asana"
        description="Paste a personal access token from Asana's developer console. Slub keeps it on the server and never shows it again."
        status={error ?? status}
        control={
          result?.connected ? (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void run({ action: "disconnect" })}
            >
              Disconnect
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              <Input
                size="sm"
                type="password"
                className="w-full sm:w-56"
                aria-label="Asana personal access token"
                placeholder="Personal access token"
                autoComplete="off"
                value={token}
                disabled={view.status !== "ready"}
                onChange={(event) => setToken(event.target.value)}
              />
              <Button
                size="sm"
                type="button"
                disabled={busy || token.trim() === "" || view.status !== "ready"}
                onClick={() =>
                  void run({ action: "connect", token: token.trim() }, () => setToken(""))
                }
              >
                {busy ? "Connecting…" : "Connect"}
              </Button>
            </div>
          )
        }
      />
      {result?.connected ? (
        <>
          <SettingsRow
            title="Link new threads to cards"
            description="After three turns, a thread in a project with an Asana board is linked to a card with a matching name, or gets a new card. Unlinking a thread stops this for it."
            control={
              <Switch
                checked={result.autoAttach}
                disabled={busy}
                onCheckedChange={(checked) =>
                  void run({ action: "settings", autoAttach: Boolean(checked) })
                }
                aria-label="Link new threads to cards"
              />
            }
          />
          <SettingsRow
            title="Link address"
            description="The page cards use to open a thread in Slub Code. It must be https."
            control={
              <Input
                key={result.linkBase}
                size="sm"
                className="w-full sm:w-64"
                aria-label="Link address"
                disabled={busy}
                defaultValue={result.linkBase}
                onChange={(event) => setLinkBase(event.target.value)}
                onBlur={() => {
                  if (linkBase !== null && linkBase.trim() !== result.linkBase) {
                    void run({ action: "settings", linkBase: linkBase.trim() });
                  }
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
          <SettingsRow
            title="Feedback board"
            description={
              result.feedbackBoardIsDefault
                ? "Where the toolbar's Feedback button files cards. Leave it empty to use the board of your Slub Code project."
                : result.feedbackBoardUrl === null
                  ? "Where the toolbar's Feedback button files cards. Paste an Asana board address, or give a project named Slub Code a board."
                  : "Where the toolbar's Feedback button files cards. Clear it to use the board of your Slub Code project."
            }
            control={
              <Input
                key={`${result.feedbackBoardIsDefault}:${result.feedbackBoardUrl}`}
                size="sm"
                className="w-full sm:w-64"
                aria-label="Feedback board"
                placeholder={
                  result.feedbackBoardIsDefault
                    ? "Slub Code project's board"
                    : "Asana board address"
                }
                disabled={busy}
                defaultValue={result.feedbackBoardIsDefault ? "" : (result.feedbackBoardUrl ?? "")}
                onBlur={(event) => {
                  const next = event.currentTarget.value.trim();
                  const saved = result.feedbackBoardIsDefault
                    ? ""
                    : (result.feedbackBoardUrl ?? "");
                  if (next !== saved) void run({ action: "settings", feedbackBoard: next });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            }
          />
        </>
      ) : null}
    </>
  );
}

/** A project's Asana board address, kept on each machine that has the project. */
export function ProjectAsanaBoardRow({
  members,
}: {
  readonly members: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly id: string }>;
}) {
  const first = members[0];
  const [view, setView] = useState<SlubAsanaResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const environmentId = first?.environmentId ?? null;
  const projectId = first?.id ?? null;

  useEffect(() => {
    if (environmentId === null || projectId === null) return;
    let live = true;
    void asanaCall(environmentId, { action: "state", projectId }).then((outcome) => {
      if (live && outcome.ok) setView(outcome.result);
    });
    return () => {
      live = false;
    };
  }, [environmentId, projectId]);

  if (first === undefined || view === null || !view.connected) return null;

  const save = async (url: string) => {
    if (url.trim() === (view.boardUrl ?? "")) return;
    setSaving(true);
    setError(null);
    let last: SlubAsanaResult | null = null;
    for (const member of members) {
      const outcome = await asanaCall(member.environmentId, {
        action: "setBoard",
        projectId: member.id,
        url: url.trim(),
      });
      if (!outcome.ok) {
        setError(outcome.message);
        break;
      }
      last = outcome.result;
    }
    setSaving(false);
    if (last !== null) setView(last);
  };

  return (
    <SettingsRow
      title="Asana board"
      description="The board's address in Asana. Threads in this project open it and get cards on it. Leave it empty to turn Asana off for the project."
      status={error ?? undefined}
      control={
        <Input
          key={view.boardUrl ?? ""}
          size="sm"
          className="w-full sm:w-72"
          aria-label="Asana board address"
          placeholder="https://app.asana.com/0/…/board"
          disabled={saving}
          defaultValue={view.boardUrl ?? ""}
          onBlur={(event) => void save(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      }
    />
  );
}
