import { useEffect } from "react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import * as Option from "effect/Option";
import type { ChatMessage } from "../types";
import { useEnvironmentPresentation } from "../state/presentation";
import { usePreparedConnection } from "../state/session";
import { environmentThreadDetails } from "../state/threads";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  consumeReadAloudSend,
  isReadAloudSuppressed,
  startAutoReadAloud,
  useReadAloud,
  stopReadAloud,
} from "../readAloud";

export function useAutoReadAloud(
  environmentId: EnvironmentId | null,
  threadId: string | null,
  run: ThreadRunSummary | null,
  messages: readonly ChatMessage[],
  active: boolean,
) {
  const { presentation } = useEnvironmentPresentation(environmentId);
  const configured = Boolean(presentation?.serverConfig?.settings.cloudSpeechCredentials.speechify);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const completion = useReadAloud((state) => state.completion);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases playback when navigating away from the visible conversation
  useEffect(
    () => () => {
      if (active && environmentId && threadId) stopReadAloud();
    },
    [environmentId, threadId, active],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes turn completion to start external audio only for this client's visible submission
  useEffect(() => {
    if (!completion) return;
    if (isReadAloudSuppressed()) {
      if (useReadAloud.getState().completion !== null) {
        useReadAloud.setState({ completion: null });
      }
      return;
    }
    if (
      completion.environmentId !== environmentId ||
      completion.threadId !== threadId ||
      completion.runId !== run?.runId ||
      run.status !== "completed" ||
      !environmentId ||
      !threadId ||
      !prepared
    )
      return;
    // ChatView's messages omit assistant text (see ThreadStructure), so read the reply once here
    // rather than subscribing to every streamed token.
    const projection = appAtomRegistry.get(
      environmentThreadDetails.threadAtom({ environmentId, threadId: threadId as ThreadId }),
    )?.projection;
    const reply = projection?.turnItems.findLast(
      (item) =>
        item.type === "assistant_message" && item.runId === run.runId && item.delivery !== "async",
    );
    const user = messages.find((message) => message.role === "user" && message.runId === run.runId);
    if (reply?.type !== "assistant_message" || reply.streaming || !user) return;
    useReadAloud.setState({ completion: null });
    const own = consumeReadAloudSend(environmentId, threadId, user.id);
    if (
      own &&
      configured &&
      active &&
      document.visibilityState === "visible" &&
      document.hasFocus()
    )
      startAutoReadAloud(prepared, reply.messageId, reply.text);
  }, [environmentId, threadId, run, messages, prepared, active, completion, configured]);
}
