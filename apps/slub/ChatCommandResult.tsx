import {
  AuthOrchestrationOperateScope,
  TERMINAL_SEQUENCE_GROUND,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  readTerminalOutputUpdate,
  terminalOutputReplay,
} from "@t3tools/client-runtime/state/terminal";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";
import { Button } from "../web/src/components/ui/button";
import { newMessageId } from "../web/src/lib/utils";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { readThreadShell } from "../web/src/state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../web/src/state/session";
import { terminalEnvironment } from "../web/src/state/terminal";
import { threadEnvironment } from "../web/src/state/threads";
import {
  chatCommandEndMarker,
  chatCommandStartMarker,
  formatChatCommandResult,
  type ChatCommandResultTarget,
} from "./chatCommandOutput";

interface CommandResult {
  readonly target: ScopedThreadRef;
  readonly exitCode: number;
  readonly text: string;
  readonly messageId: ReturnType<typeof newMessageId>;
  readonly status: "ready" | "sending" | "sent" | "failed";
}

const results = new Map<string, CommandResult>();
const listeners = new Set<() => void>();
const keyOf = (threadRef: ScopedThreadRef, terminalId: string) =>
  JSON.stringify([scopedThreadKey(threadRef), terminalId]);

function setResult(key: string, result: CommandResult) {
  results.set(key, result);
  if (results.size > 128) results.delete(results.keys().next().value!);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

async function sendResult(key: string) {
  const result = results.get(key);
  if (!result || result.status === "sending" || result.status === "sent") return;
  const { environmentId, threadId } = result.target;
  const thread = readThreadShell(result.target);
  if (!thread || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    setResult(key, { ...result, status: "failed" });
    return;
  }
  setResult(key, { ...result, status: "sending" });
  const sent = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId,
      input: {
        threadId,
        message: { messageId: result.messageId, role: "user", text: result.text, attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "queue",
      },
    },
    { reportFailure: false },
  );
  setResult(key, { ...result, status: sent._tag === "Success" ? "sent" : "failed" });
}

export function observeChatCommand({
  threadRef,
  terminalId,
  command,
  marker,
  target,
}: {
  threadRef: ScopedThreadRef;
  terminalId: string;
  command: string;
  marker: string;
  target: ChatCommandResultTarget;
}) {
  const key = keyOf(threadRef, terminalId);
  const atom = terminalEnvironment.observe({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId, terminalId },
  });
  const start = chatCommandStartMarker(marker);
  const end = chatCommandEndMarker(marker);
  let cursor = INITIAL_TERMINAL_OUTPUT_CURSOR;
  let capturing = false;
  let pending = "";
  let output = "";
  let unsubscribe = () => {};
  const finish = (exitCode: number, output: string) => {
    unsubscribe();
    setResult(key, {
      exitCode,
      target: target.threadRef,
      text: formatChatCommandResult(command, exitCode, output),
      messageId: newMessageId(),
      status: "ready",
    });
    if (exitCode !== 0 || target.requested) void sendResult(key);
  };

  unsubscribe = appAtomRegistry.subscribe(atom, (result) => {
    if (result._tag !== "Success") return;
    const { status, error, version } = result.value;
    if (version === 0) return;
    const update = readTerminalOutputUpdate(result.value.output, cursor);
    const replay = update.type === "reset" || cursor.sequenceState !== TERMINAL_SEQUENCE_GROUND;
    cursor = update.cursor;
    if (replay || update.type !== "none") {
      if (replay) {
        capturing = false;
        pending = terminalOutputReplay(result.value.output);
        output = "";
      } else if (update.type === "append") {
        pending += update.data;
      }
      if (!capturing) {
        const index = pending.indexOf(start);
        if (index !== -1) {
          capturing = true;
          pending = pending.slice(index + start.length);
        }
      }
      const endIndex = capturing ? pending.indexOf(end) : -1;
      const terminator = endIndex < 0 ? -1 : pending.indexOf("\x07", endIndex + end.length);
      if (terminator !== -1) {
        const status = pending.slice(endIndex + end.length, terminator);
        if (/^\d{1,3}$/.test(status)) {
          finish(Number(status), output + pending.slice(0, endIndex));
          return;
        }
      }
      // Keep enough overlap to recognize a marker split across terminal chunks.
      const overlap = Math.max(start.length, end.length + 4);
      if (pending.length > overlap) {
        if (capturing)
          output += pending.slice(
            0,
            Math.min(pending.length - overlap, Math.max(0, 32_001 - output.length)),
          );
        pending = pending.slice(-overlap);
      }
    }
    if (status === "error") finish(1, error ?? "The terminal could not start the command.");
    if (status === "closed" || status === "exited") unsubscribe();
  });
  return unsubscribe;
}

export function ChatCommandResultBar({
  threadRef,
  terminalId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
}) {
  const gt = useGT();
  const key = keyOf(threadRef, terminalId);
  const result = useSyncExternalStore(subscribe, () => results.get(key));
  const canSend = useEnvironmentScope(
    result?.target.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  if (!result) return null;
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-2 py-1 text-xs">
      <span>{gt("Exit status {code}", { code: result.exitCode })}</span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={!canSend || result.status === "sending" || result.status === "sent"}
        onClick={() => void sendResult(key)}
      >
        {result.status === "sent"
          ? gt("Results sent to agent")
          : result.status === "sending"
            ? gt("Sending results…")
            : result.status === "failed"
              ? gt("Retry sending results")
              : gt("Send results to agent")}
      </Button>
    </div>
  );
}
