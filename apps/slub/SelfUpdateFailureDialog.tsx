import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import type { Atom } from "effect/reactivity";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  LoaderCircleIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { useComposerDraftStore, type DraftId } from "../web/src/composerDraftStore";
import { createNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { newProjectId } from "../web/src/lib/utils";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { readProjects, readThreadShell, waitForProject } from "../web/src/state/entities";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { projectEnvironment } from "../web/src/state/projects";
import { serverEnvironment } from "../web/src/state/server";
import type { SelfUpdateFailure } from "./selfUpdateContract.ts";

type Command<I, A> = AtomCommand<{ environmentId: EnvironmentId; input: I }, A, unknown> & {
  permissionAtom: (environmentId: EnvironmentId | null) => Atom.Atom<boolean>;
};
const commands = serverEnvironment as unknown as {
  slubSelfUpdateFailure: Command<Record<string, never>, SelfUpdateFailure | null>;
  slubSelfUpdateDismiss: Command<{ since: number }, boolean>;
  slubSelfUpdateFixThread: Command<
    { since: number; threadId: string; draftId: string },
    NonNullable<SelfUpdateFailure["fixThread"]>
  >;
};
const notify = (type: "info" | "error" | "success", title: string) =>
  toastManager.add(stackedThreadToast({ type, title }));

function usePermission(atom: Atom.Atom<boolean>) {
  return useSyncExternalStore(
    (listener) => appAtomRegistry.subscribe(atom, listener),
    () => appAtomRegistry.get(atom),
  );
}

export function selfUpdateFixPrompt(failure: SelfUpdateFailure) {
  const fence = "`".repeat(
    Math.max(3, ...[...failure.excerpt.matchAll(/`+/g)].map((match) => match[0].length + 1)),
  );
  return (
    "Slub Code's background update failed. Find the cause and fix it on the `slub` branch, then confirm the failing build step now passes; the updater retries by itself once `slub` moves.\n\n" +
    `Commit: ${failure.commit ?? "unknown"}\nError: ${failure.error}\n\n${fence}text\n${failure.excerpt}\n${fence}\n\nFull log: ${failure.logPath}`
  );
}

export function SelfUpdateFailureDialog() {
  const environmentId = usePrimaryEnvironmentId();
  const router = useRouter();
  const [failure, setFailure] = useState<SelfUpdateFailure | null>(null);
  const [pending, setPending] = useState<"fix" | "dismiss" | "copy" | null>(null);
  const [copied, setCopied] = useState(false);
  const canRead = usePermission(commands.slubSelfUpdateFailure.permissionAtom(environmentId));
  const canFix = usePermission(commands.slubSelfUpdateFixThread.permissionAtom(environmentId));
  const canDismiss = usePermission(commands.slubSelfUpdateDismiss.permissionAtom(environmentId));

  useEffect(() => {
    let active = true;
    const open = async () => {
      if (!environmentId || !canRead) {
        notify("error", "This connection cannot read update failure details");
        return;
      }
      notify("info", "Reading the update log");
      const result = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateFailure, {
        environmentId,
        input: {},
      });
      if (!active) return;
      if (result._tag !== "Success") notify("error", "Could not read the update log");
      else if (!result.value) notify("info", "Slub Code's last update didn't fail");
      else {
        setCopied(false);
        setFailure(result.value);
      }
    };
    window.addEventListener("slub-update-failure", open);
    return () => {
      active = false;
      window.removeEventListener("slub-update-failure", open);
    };
  }, [environmentId, canRead]);

  const fix = async () => {
    if (!failure || !environmentId || pending) return;
    setPending("fix");
    try {
      // Re-read before creating a draft: another window may already have opened the fix.
      const latest = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateFailure, {
        environmentId,
        input: {},
      });
      if (latest._tag !== "Success" || latest.value?.since !== failure.since)
        throw new Error("This update failure has changed. Open the update details again.");
      let target = latest.value.fixThread;
      if (!target) {
        let project = readProjects().find(
          (entry) =>
            entry.environmentId === environmentId &&
            entry.workspaceRoot === failure.repo &&
            !entry.archivedAt,
        );
        if (!project) {
          const projectId = newProjectId();
          const result = await runAtomCommand(appAtomRegistry, projectEnvironment.create, {
            environmentId,
            input: {
              projectId,
              title: "Slub Code",
              workspaceRoot: failure.repo,
              createWorkspaceRootIfMissing: false,
              defaultModelSelection: null,
            },
          });
          if (result._tag !== "Success")
            throw new Error("Could not add the Slub Code checkout as a project.");
          project = (await waitForProject(scopeProjectRef(environmentId, projectId))) ?? undefined;
        }
        if (!project) throw new Error("The Slub Code project is unavailable.");
        const opened = await createNewThreadHandler(router)(
          scopeProjectRef(environmentId, project.id),
          {
            prompt: selfUpdateFixPrompt(failure),
            branch: "slub",
            envMode: "local",
            startFromOrigin: false,
          },
        );
        if (!opened) throw new Error("Could not open the fix thread.");
        const draft = useComposerDraftStore.getState();
        const typed = draft.getComposerDraft(opened.draftId)?.prompt ?? "";
        const prompt = selfUpdateFixPrompt(failure);
        if (!typed.includes(prompt)) draft.setPrompt(opened.draftId, `${prompt}\n\n${typed}`);
        const saved = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateFixThread, {
          environmentId,
          input: { since: failure.since, ...opened },
        });
        if (saved._tag !== "Success")
          throw new Error("The fix draft opened, but its reference could not be saved. Try again.");
        target = saved.value;
        setFailure({ ...failure, fixThread: target });
      }
      if (readThreadShell({ environmentId, threadId: target.threadId as ThreadId })) {
        await router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: target.threadId },
        });
      } else if (useComposerDraftStore.getState().getDraftSession(target.draftId as DraftId)) {
        await router.navigate({ to: "/draft/$draftId", params: { draftId: target.draftId } });
      } else throw new Error("The saved fix draft is on another device or has been deleted.");
      setFailure(null);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Could not open the fix thread");
    } finally {
      setPending(null);
    }
  };

  const dismiss = async () => {
    if (!failure || !environmentId || pending) return;
    setPending("dismiss");
    try {
      const result = await runAtomCommand(appAtomRegistry, commands.slubSelfUpdateDismiss, {
        environmentId,
        input: { since: failure.since },
      });
      if (result._tag !== "Success" || !result.value) throw new Error();
      setFailure(null);
      notify("success", "Update failure dismissed");
    } catch {
      notify("error", "Could not dismiss this update failure. It may have changed.");
    } finally {
      setPending(null);
    }
  };

  return (
    <Dialog
      open={failure !== null}
      onOpenChange={(open) => {
        if (!open && !pending) setFailure(null);
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <AlertCircleIcon className="mr-2 inline size-5 text-destructive" />
            Slub Code couldn't update
          </DialogTitle>
          <DialogDescription>{failure?.error}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="mb-3 break-all text-sm text-muted-foreground">
            Commit {failure?.commit ?? "unknown"} ·{" "}
            {failure ? new Date(failure.since * 1000).toLocaleString() : ""}
          </p>
          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 font-mono text-xs text-foreground">
            {failure?.excerpt}
          </pre>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={pending !== null}
            onClick={async () => {
              if (!failure) return;
              setPending("copy");
              try {
                await navigator.clipboard.writeText(
                  `${failure.message}\n${selfUpdateFixPrompt(failure)}`,
                );
                setCopied(true);
              } catch {
                notify("error", "Could not copy the log");
              } finally {
                setPending(null);
              }
            }}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied" : "Copy log"}
          </Button>
          <Button
            variant="outline"
            disabled={pending !== null || !canDismiss}
            onClick={() => void dismiss()}
          >
            {pending === "dismiss" ? <LoaderCircleIcon className="animate-spin" /> : <XIcon />}
            Dismiss
          </Button>
          <Button disabled={pending !== null || !canFix} onClick={() => void fix()}>
            {pending === "fix" ? <LoaderCircleIcon className="animate-spin" /> : <WrenchIcon />}
            {failure?.fixThread ? "Open fix thread" : "Fix it in Slub Code"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
