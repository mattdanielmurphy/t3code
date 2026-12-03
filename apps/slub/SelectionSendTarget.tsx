import type { AssistantCitation, ScopedThreadRef, ScopedProjectRef } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { useGT } from "gt-react";
import { ChevronDownIcon, ListPlusIcon, PlayIcon } from "lucide-react";
import { Button } from "../web/src/components/ui/button";
import { CommandDialog } from "../web/src/components/ui/command";
import { openCommandPalette } from "../web/src/commandPaletteBus";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { useQuietThreadShell } from "../web/src/state/entities";
import { serverEnvironment } from "../web/src/state/server";
import type { SideChatMessage } from "../web/src/components/chat/useSideChat";
import { toastManager } from "../web/src/components/ui/toast";
import { SendTargetPicker } from "./SlubSendTarget";
import type { SlubProjectGuessInput, SlubProjectGuessResult } from "./projectGuessContract";
import { useProjectTagSend } from "./useProjectTagSend";

const guessCommand = serverEnvironment as unknown as {
  readonly slubProjectGuess: AtomCommand<
    {
      readonly environmentId: ScopedThreadRef["environmentId"];
      readonly input: SlubProjectGuessInput;
    },
    SlubProjectGuessResult,
    unknown
  >;
};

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
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const setMenuOpen = (value: boolean) => {
    props.onOpenChange(value);
    setOpen(value);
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
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMenuOpen(false);
    props.onOpenChange(true);
    try {
      const result = await runAtomCommand(
        appAtomRegistry,
        guessCommand.slubProjectGuess,
        {
          environmentId: props.threadRef.environmentId,
          input: {
            text: props.citation.text,
            ...(thread ? { originProjectId: thread.projectId } : {}),
          },
        },
        { reportFailure: false, reportDefect: false },
      );
      pending.current = false;
      await send(
        result._tag === "Success" && result.value.projectId !== null
          ? {
              environmentId: props.threadRef.environmentId,
              projectId: result.value.projectId as ScopedProjectRef["projectId"],
            }
          : null,
        queue,
      );
    } catch (error) {
      report(error);
    } finally {
      pending.current = false;
      setBusy(false);
      props.onOpenChange(false);
    }
  };
  const sideReason =
    props.sideChatDisabledReason ?? (!props.onSideChat ? gt("Side chats are unavailable.") : null);
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={props.disabled || busy || sideReason !== null}
        title={sideReason ?? gt("Start a side agent with this selection")}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!props.onSideChat || pending.current) return;
          pending.current = true;
          setBusy(true);
          void props
            .onSideChat({
              text: `${serializeAssistantCitation(props.citation)}\n\nDo this.`,
              attachments: [],
              titleSeed: props.citation.text.slice(0, 120),
            })
            .then((sent) => {
              if (sent) props.onSent();
            })
            .catch(report)
            .finally(() => {
              pending.current = false;
              setBusy(false);
            });
        }}
      >
        {gt("Side agent")}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={props.disabled || busy || !thread}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setMenuOpen(true)}
      >
        {gt("Send to")}
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </Button>
      <CommandDialog open={open} onOpenChange={setMenuOpen}>
        {open ? (
          <SendTargetPicker
            environmentId={props.threadRef.environmentId}
            chosenProjectId={null}
            onClose={() => setMenuOpen(false)}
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
