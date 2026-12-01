import { useEffect } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import * as Option from "effect/Option";
import type { ChatMessage } from "../types";
import { useEnvironmentPresentation } from "../state/presentation";
import { usePreparedConnection } from "../state/session";
import { consumeReadAloudSend, startReadAloud, useReadAloud, stopReadAloud } from "../readAloud";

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
    if (
      !completion ||
      completion.environmentId !== environmentId ||
      completion.threadId !== threadId ||
      completion.runId !== run?.runId ||
      run.status !== "completed" ||
      !environmentId ||
      !threadId ||
      !prepared
    )
      return;
    const reply = messages.findLast(
      (message) => message.role === "assistant" && message.runId === run.runId,
    );
    const user = messages.find((message) => message.role === "user" && message.runId === run.runId);
    if (!reply || reply.streaming || !user) return;
    useReadAloud.setState({ completion: null });
    const own = consumeReadAloudSend(environmentId, threadId, user.id);
    if (
      own &&
      configured &&
      active &&
      document.visibilityState === "visible" &&
      document.hasFocus()
    )
      startReadAloud(prepared, reply.id, reply.text, true);
  }, [environmentId, threadId, run, messages, prepared, active, completion, configured]);
}
