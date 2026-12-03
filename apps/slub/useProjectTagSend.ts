import { useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ProjectId, ThreadId, type EnvironmentId, type RuntimeMode } from "@t3tools/contracts";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { readProjects } from "../web/src/state/entities";
import { threadEnvironment } from "../web/src/state/threads";
import { useOrchestrationCommand } from "../web/src/state/use-orchestration-command";
import { newMessageId } from "../web/src/lib/utils";
import { buildThreadRouteParams } from "../web/src/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../web/src/types";
import { startFanoutThread } from "../web/src/components/chat/chatViewSend";
import { dispatchSendPlan, type SendComponent } from "./projectTags";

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
      // Validate all projects before starting any part, including the current thread.
      for (const component of input.plan) {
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
          const start = (threadId: ThreadId) =>
            startTurn({
              environmentId,
              input: {
                threadId,
                // Attachments and context belong to the whole message and stay with the current thread.
                message: {
                  messageId: newMessageId(),
                  role: "user" as const,
                  attachments: [],
                  text: component.text,
                },
                modelSelection: component.modelSelection,
                runtimeMode,
                interactionMode: DEFAULT_INTERACTION_MODE,
                titleSeed: title,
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
