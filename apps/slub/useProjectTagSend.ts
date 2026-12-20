import { useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  ProjectId,
  ThreadId,
  type EnvironmentId,
  type OrchestrationMessageContext,
  type RuntimeMode,
} from "@t3tools/contracts";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { readProjects, readThreadShell } from "../web/src/state/entities";
import { threadEnvironment } from "../web/src/state/threads";
import { useOrchestrationCommand } from "../web/src/state/use-orchestration-command";
import { newMessageId } from "../web/src/lib/utils";
import { buildThreadRouteParams } from "../web/src/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../web/src/types";
import { withMessageContext } from "../web/src/components/ChatView.logic";
import {
  startFanoutThread,
  type prepareTurnAttachments,
} from "../web/src/components/chat/chatViewSend";
import { autoIntakeContext } from "./autoIntake";
import { dispatchSendPlan, type ProjectTag, type SendComponent } from "./projectTags";

// A serialized chip pasted from elsewhere cannot authorize delivery. Keep only the IDs chosen
// in this window, so a draft restored after a restart needs a fresh pick.
const paragraphRecipients = new Map<string, string>();
export function rememberParagraphRecipient(environmentId: EnvironmentId, tag: ProjectTag) {
  if (tag.shareThreadId)
    paragraphRecipients.set(
      tag.blockId,
      scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(tag.shareThreadId))),
    );
}

export function useProjectTagSend(defaultEnvironmentId: EnvironmentId, runtimeMode: RuntimeMode) {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const navigate = useNavigate();
  const progress = useRef(new Map<string, Set<string>>());
  const uncertain = useRef(new Map<string, ThreadId>());

  return async (input: {
    readonly plan: ReadonlyArray<SendComponent>;
    readonly draftKey: string;
    readonly current: () => Promise<AtomCommandResult<unknown, unknown>>;
    readonly createdAt: string;
    readonly environmentId?: EnvironmentId;
    readonly notifyStarted?: boolean;
    readonly attachments?: Awaited<ReturnType<typeof prepareTurnAttachments>>;
    readonly context?: OrchestrationMessageContext | undefined;
  }) => {
    const environmentId = input.environmentId ?? defaultEnvironmentId;
    if (input.plan.length === 1 && input.plan[0]?.target === "current") return input.current();
    const key = input.draftKey;
    let receipts = progress.current.get(key);
    if (!receipts) {
      receipts = new Set();
      progress.current.set(key, receipts);
    }
    const result = await settlePromise(async () => {
      const recipients = new Map<string, NonNullable<ReturnType<typeof readThreadShell>>>();
      // Validate all projects before starting any part, including the current thread.
      for (const component of input.plan) {
        if (component.share && typeof component.target === "object") {
          const ref = scopeThreadRef(environmentId, ThreadId.make(component.target.threadId));
          const recipient = readThreadShell(ref);
          if (
            !recipient ||
            recipient.archivedAt ||
            recipient.deletedAt ||
            recipient.projectId !== component.projectId ||
            recipient.title !== component.share.name ||
            scopedThreadKey(ref) === key ||
            paragraphRecipients.get(component.share.blockId) !== scopedThreadKey(ref)
          ) {
            throw new Error(m(msg("Choose another thread again to share this paragraph.")));
          }
          recipients.set(component.id, recipient);
        }
        if (component.target !== "new") continue;
        if (
          !readProjects().some(
            (project) =>
              project.environmentId === environmentId &&
              project.id === component.projectId &&
              project.archivedAt == null,
          )
        ) {
          throw new Error(
            m(msg("A tagged project is no longer available. Remove its tag and try again.")),
          );
        }
      }
      await dispatchSendPlan(
        input.plan,
        async (component) => {
          if (component.target === "current") {
            const sent = await input.current();
            if (sent._tag === "Failure") throw squashAtomCommandFailure(sent);
            return;
          }
          const title = component.text.split("\n")[0]!.trim().slice(0, 120);
          // Each destination claims its own copy of the uploads its text references.
          const referencedIds = new Set(
            collectComposerContextReferences(component.text).map(
              (reference) => reference.contextId,
            ),
          );
          const records = (input.context?.records ?? []).flatMap((record) =>
            (record.kind === "image" || record.kind === "file") &&
            "attachmentId" in record &&
            referencedIds.has(record.contextId)
              ? [record]
              : [],
          );
          const attachmentIds = new Set(records.map((record) => record.attachmentId));
          const attachments = (input.attachments ?? []).filter(
            (attachment) => attachment.id !== undefined && attachmentIds.has(attachment.id),
          );
          const context = records.length > 0 ? { version: 1 as const, records } : undefined;
          const recipient = recipients.get(component.id);
          const start = (threadId: ThreadId) =>
            startTurn({
              environmentId,
              input: {
                threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user" as const,
                  attachments,
                  ...withMessageContext({
                    text: component.text,
                    context: component.autoIntake
                      ? autoIntakeContext(component.text, context)
                      : context,
                  }),
                },
                modelSelection: recipient?.modelSelection ?? component.modelSelection,
                runtimeMode: recipient?.runtimeMode ?? runtimeMode,
                interactionMode: recipient?.interactionMode ?? DEFAULT_INTERACTION_MODE,
                ...(recipient ? {} : { titleSeed: title }),
                createdAt: input.createdAt,
                ...(component.target === "new"
                  ? {
                      bootstrap: {
                        createThread: {
                          projectId: ProjectId.make(component.projectId!),
                          title,
                          modelSelection: component.modelSelection,
                          runtimeMode,
                          interactionMode: DEFAULT_INTERACTION_MODE,
                          branch: null,
                          worktreePath: null,
                          createdAt: input.createdAt,
                        },
                      },
                    }
                  : {}),
              },
            });
          const openThread = (threadId: ThreadId) => {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
            });
          };
          if (component.target !== "new") {
            const sent = await start(ThreadId.make(component.target.threadId));
            if (sent._tag === "Failure") throw squashAtomCommandFailure(sent);
            return;
          }
          const started = await startFanoutThread({
            retryKey: JSON.stringify([key, component]),
            model: component.modelSelection.model,
            uncertainSubmissions: uncertain.current,
            start: async (threadId) => {
              const result = await start(threadId);
              if (result._tag === "Success" && input.notifyStarted) {
                toastManager.add(
                  stackedThreadToast({
                    type: "success",
                    title: m(msg("Thread started")),
                    description: title,
                    actionProps: {
                      children: m(msg("Open thread")),
                      onClick: () => openThread(threadId),
                    },
                  }),
                );
              }
              return result;
            },
            openThread,
          });
          if (!started)
            throw new Error(
              m(
                msg(
                  "A project message could not be sent. Your draft was restored; successful parts will not be sent again.",
                ),
              ),
            );
        },
        receipts,
      );
    });
    if (result._tag === "Success") progress.current.delete(key);
    return result;
  };
}
