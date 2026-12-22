import {
  DEFAULT_SERVER_SETTINGS,
  type AssistantCitation,
  type ModelSelection,
  type ScopedThreadRef,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { exhaustedUsageWindow, resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  GitForkIcon,
  ListPlusIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
} from "lucide-react";
import { Button } from "../web/src/components/ui/button";
import { CommandDialog } from "../web/src/components/ui/command";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../web/src/components/ui/select";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { Spinner } from "../web/src/components/ui/spinner";
import { openCommandPalette } from "../web/src/commandPaletteBus";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { useProject, useQuietThreadShell } from "../web/src/state/entities";
import { useEnvironment, useEnvironmentProviders } from "../web/src/state/environments";
import { providerInstanceEntriesFor } from "../web/src/providerInstances";
import { ProviderModelPicker } from "../web/src/components/chat/ProviderModelPicker";
import { TraitsPicker } from "../web/src/components/chat/TraitsPicker";
import type { SideChatMessage } from "../web/src/components/chat/useSideChat";
import { toastManager } from "../web/src/components/ui/toast";
import { SlubTextArea, useTextAreaSubmit } from "./TextArea";
import { SendTargetPicker } from "./SlubSendTarget";
import { useProjectTagSend } from "./useProjectTagSend";
import { modelEffortChoicesFor, resolveSendSelection, scoreAutoEffort } from "./thinkingEffort";

// The overlay adds this callback to the existing add-project intent.
const openSelectionProjectPicker = openCommandPalette as (detail: {
  readonly open: "add-project";
  readonly onProjectPicked: (project: ScopedProjectRef) => Promise<void>;
}) => void;

export function selectionPrompt(citation: AssistantCitation, title: string, queue: boolean) {
  const quote = citation.text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `${queue ? "/queue " : ""}From thread: ${title.replace(/\s+/gu, " ")}\n\n${quote}${queue ? "" : "\n\nDo this."}`;
}

export function SelectionSendTarget(props: {
  readonly citation: AssistantCitation;
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  readonly sideChatDisabledReason?: string | null | undefined;
  readonly onSideChat?: ((message: SideChatMessage) => Promise<boolean>) | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const thread = useQuietThreadShell(props.threadRef);
  const { openScratchProject } = useScratchProject();
  const dispatch = useProjectTagSend(
    props.threadRef.environmentId,
    thread?.runtimeMode ?? "approval-required",
  );
  const [menu, setMenu] = useState<"agent" | "project" | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const setMenuOpen = (value: typeof menu) => {
    props.onOpenChange(value !== null);
    setMenu(value);
  };
  const report = (error: unknown) => {
    toastManager.add({
      type: "error",
      title: gt("Could not send selection"),
      description: error instanceof Error ? error.message : String(error),
    });
  };
  const send = async (project: ScopedProjectRef | null, queue = false) => {
    if (pending.current || !thread) return;
    pending.current = true;
    setBusy(true);
    try {
      const scratch =
        project === null ? await openScratchProject(props.threadRef.environmentId) : null;
      const projectId = project?.projectId ?? scratch?.id;
      if (!projectId) return;
      const result = await dispatch({
        plan: [
          {
            id: "selection",
            target: "new",
            projectId,
            text: selectionPrompt(props.citation, thread.title, queue),
            autoIntake: project === null,
            modelSelection: thread.modelSelection,
            thinkingLevel: null,
          },
        ],
        environmentId: project?.environmentId ?? props.threadRef.environmentId,
        draftKey: JSON.stringify([props.citation, projectId, queue]),
        current: async () => {
          throw new Error("Selection sends require a new thread");
        },
        createdAt: new Date().toISOString(),
        notifyStarted: true,
      });
      if (result._tag === "Success") props.onSent();
      else report(squashAtomCommandFailure(result));
    } catch (error) {
      report(error);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const triage = async (queue: boolean) => {
    setMenuOpen(null);
    await send(null, queue);
  };
  const sideReason =
    props.sideChatDisabledReason ?? (!props.onSideChat ? gt("Side chats are unavailable.") : null);
  return (
    <>
      <SharedTooltipTrigger
        label={sideReason ?? gt("Start a side agent with this selection")}
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-haspopup="dialog"
            aria-expanded={menu === "agent"}
            aria-description={sideReason ?? undefined}
            disabled={props.disabled || busy || !thread || sideReason !== null}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setMenuOpen("agent")}
          />
        }
      >
        {gt("Side agent")}
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </SharedTooltipTrigger>
      {menu === "agent" && thread && props.onSideChat ? (
        <SelectionAgentPicker
          citation={props.citation}
          thread={thread}
          busy={busy}
          onClose={() => {
            if (!pending.current) setMenuOpen(null);
          }}
          onLaunch={async (message) => {
            if (!props.onSideChat || pending.current) return;
            pending.current = true;
            setBusy(true);
            try {
              if (await props.onSideChat(message)) {
                setMenuOpen(null);
                props.onSent();
              }
            } catch (error) {
              report(error);
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        />
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={props.disabled || busy || !thread}
        aria-haspopup="dialog"
        aria-expanded={menu === "project"}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setMenuOpen("project")}
      >
        {gt("Send to")}
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </Button>
      <CommandDialog
        open={menu === "project"}
        onOpenChange={(open) => setMenuOpen(open ? "project" : null)}
      >
        {menu === "project" ? (
          <SendTargetPicker
            environmentId={props.threadRef.environmentId}
            chosenProjectId={null}
            onClose={() => setMenuOpen(null)}
            onPick={(choice) => {
              void send(choice.kind === "project" ? (choice.project as ScopedProjectRef) : null);
            }}
            onNewProject={() =>
              openSelectionProjectPicker({
                open: "add-project",
                onProjectPicked: (project) => send(project),
              })
            }
            leadingItems={[
              {
                kind: "action",
                value: "selection:queue",
                title: gt("Triage: queue it"),
                searchTerms: ["triage", "queue", "later"],
                icon: <ListPlusIcon className="size-4" />,
                run: () => triage(true),
              },
              {
                kind: "action",
                value: "selection:now",
                title: gt("Triage: do it now"),
                searchTerms: ["triage", "do", "now"],
                icon: <PlayIcon className="size-4" />,
                run: () => triage(false),
              },
            ]}
          />
        ) : null}
      </CommandDialog>
    </>
  );
}

type SideDestination = NonNullable<SideChatMessage["launch"]>["destination"];

function SelectionAgentPicker(props: {
  readonly citation: AssistantCitation;
  readonly thread: EnvironmentThreadShell;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onLaunch: (message: SideChatMessage) => Promise<void>;
}) {
  const gt = useGT();
  const { thread } = props;
  const [destination, setDestination] = useState<SideDestination>("side-chat");
  const [instruction, setInstruction] = useState("");
  const [override, setOverride] = useState<ModelSelection | null>(null);
  // The dialog is short-lived, so the usage check reads the time it opened.
  const [openedAt] = useState(() => Date.now());
  const settings =
    useEnvironment(thread.environmentId)?.serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const providers = resolveProvidersForCwd(
    useEnvironmentProviders().get(thread.environmentId) ?? [],
    thread.worktreePath ?? project?.workspaceRoot ?? null,
  );
  const entries = providerInstanceEntriesFor(providers, settings, thread.projectId);
  const modelOptions = new Map(
    entries.map((entry) => [
      entry.instanceId,
      entry.models.filter(
        (model) =>
          !settings.providerModelPreferences?.[entry.instanceId]?.hiddenModels.includes(model.slug),
      ),
    ]),
  );
  const task = instruction.trim() || props.citation.text;
  const score = scoreAutoEffort({ text: task });
  const defaultSelection =
    resolveProjectSettings(settings, thread.projectId, project ?? undefined).settings
      .defaultModelSelection ?? thread.modelSelection;
  const selected =
    resolveNewThreadModelSelection({
      defaultSelection,
      explicitSelection: override,
      fallbackSelection: settings.fallbackModelSelection,
      providers,
      settings,
      projectId: thread.projectId,
      now: openedAt,
      preferAstra: score.tier === "high" || score.tier === "top",
    }).selection ?? defaultSelection;
  const entry = entries.find((candidate) => candidate.instanceId === selected.instanceId);
  const choices = modelEffortChoicesFor(entry?.models, selected.model, entry?.driverKind ?? "");
  const selection = entry
    ? resolveSendSelection({
        driver: entry.driverKind,
        sent: selected,
        thread: selected,
        text: task,
        tier: score.tier,
        reason: score.reasons.join(", "),
        choices,
      }).selection
    : selected;
  const selectionAvailable =
    entry?.enabled &&
    entry.isAvailable &&
    entry.installed &&
    entry.snapshot.auth.status !== "unauthenticated" &&
    !entry.snapshot.updateRequiredModels?.some((model) => model.slug === selected.model) &&
    !exhaustedUsageWindow(entry.snapshot, openedAt, selected.model);
  const destinations = [
    { id: "side-chat", label: gt("Side chat · Thread summary"), icon: MessageSquareIcon },
    { id: "fork", label: gt("Fork · Conversation history"), icon: GitForkIcon },
    { id: "new", label: gt("Fresh thread · Selection only"), icon: PlusIcon },
  ] as const;

  const { handleRef, submit: launch } = useTextAreaSubmit((final) => {
    if (props.busy || !selectionAvailable) return;
    void props.onLaunch({
      text: `${serializeAssistantCitation(props.citation)}\n\n${final.trim() || gt("Help me with this selection.")}`,
      attachments: [],
      titleSeed: props.citation.text.trim().slice(0, 120),
      launch: { destination, modelSelection: selection },
    });
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt("Side agent")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <blockquote className="line-clamp-3 break-words text-sm text-muted-foreground">
            {props.citation.text}
          </blockquote>
          <SlubTextArea
            variant="comment"
            editorTestId="side-agent-instructions"
            ariaLabel={gt("Instructions for the side agent")}
            placeholder={gt("What should the agent do with this selection?")}
            environmentId={thread.environmentId}
            projectId={thread.projectId}
            ownerKey={JSON.stringify(["side-agent", thread.environmentId, thread.id])}
            predictionHistory={() => ""}
            value={instruction}
            disabled={props.busy}
            onChange={setInstruction}
            handleRef={handleRef}
            enter="submit"
            onSubmit={launch}
            onCancel={props.onClose}
          />
          <p className="text-muted-foreground text-xs">
            {gt("Enter starts the agent · Shift+Enter adds a line")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={destination}
              disabled={props.busy}
              onValueChange={(value) => {
                if (value !== null) setDestination(value);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("Thread context")}>
                <SelectValue>
                  {destinations.find(({ id }) => id === destination)?.label}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {destinations.map(({ id, label, icon: Icon }) => (
                  <SelectItem key={id} value={id}>
                    <Icon />
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <ProviderModelPicker
              environmentId={thread.environmentId}
              activeInstanceId={selected.instanceId}
              model={selected.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={modelOptions}
              triggerAriaLabel={gt("Side agent model")}
              disabled={props.busy}
              onInstanceModelChange={(instanceId, model) => setOverride({ instanceId, model })}
            />
            {entry ? (
              <TraitsPicker
                provider={entry.driverKind}
                models={entry.models}
                model={selected.model}
                modelOptions={selected.options ?? []}
                disabled={props.busy}
                allowPromptInjectedEffort={false}
                onModelOptionsChange={(options) =>
                  setOverride({
                    instanceId: selected.instanceId,
                    model: selected.model,
                    ...(options ? { options } : {}),
                  })
                }
              />
            ) : null}
            {override ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={props.busy}
                onClick={() => setOverride(null)}
              >
                {gt("Use automatic model")}
              </Button>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button disabled={props.busy || !selectionAvailable} onClick={launch}>
            {props.busy ? <Spinner size="sm" /> : <PlayIcon />}
            {gt("Start agent")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
