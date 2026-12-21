import { createContext, useMemo, useSyncExternalStore } from "react";
import type {
  CommandId,
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  RunId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type {
  ThreadStructureTurnItem,
  ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";

export type EditAttempt = {
  readonly messageId: MessageId;
  readonly commandId: CommandId;
  readonly phase:
    | "sending"
    | "accepted"
    | "rejected"
    | "unconfirmed"
    | "delivered"
    | "failed"
    | "local";
};

export type SavedEdit = {
  readonly text: string;
  readonly base: string;
  readonly previousIds: ReadonlyArray<MessageId>;
  readonly attempt: EditAttempt;
};

type Edits = Readonly<Record<string, SavedEdit>>;
type UserItem = Extract<ThreadStructureTurnItem, { type: "user_message" }>;
const empty: Edits = {};
const cache = new Map<string, Edits>();
const listeners = new Set<() => void>();
export const sendingEdits = new Set<CommandId>();

function read(key: string): Edits {
  const cached = cache.get(key);
  if (cached) return cached;
  let edits = empty;
  try {
    edits = JSON.parse(localStorage.getItem(key) ?? "{}") as Edits;
  } catch {
    // A fresh or unavailable store has no saved edits.
  }
  cache.set(key, edits);
  return edits;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function storeSentMessageEdit(key: string, originalId: string, edit: SavedEdit) {
  const edits = { ...read(key), [originalId]: edit };
  localStorage.setItem(key, JSON.stringify(edits));
  cache.set(key, edits);
  for (const listener of listeners) listener();
}

function finishEdit(key: string, id: string, attempt: EditAttempt, phase: EditAttempt["phase"]) {
  const edit = read(key)[id];
  if (edit?.attempt.commandId !== attempt.commandId || edit.attempt.phase !== "sending") return;
  try {
    storeSentMessageEdit(key, id, { ...edit, attempt: { ...attempt, phase } });
  } catch {
    // The saved attempt can still be reconciled from its message ID on reload.
  }
}

type ProjectedUser = { readonly item: UserItem; readonly visibility: string };
type LegacyMessage = Pick<
  UserItem,
  | "messageId"
  | "text"
  | "createdBy"
  | "creationSource"
  | "attachments"
  | "context"
  | "senderThreadId"
  | "linkedSender"
  | "scheduledTaskId"
> & { readonly ordinal?: number; readonly createdAt: UserItem["updatedAt"] };

function legacyEdits(items: ReadonlyArray<LegacyMessage>) {
  const human = items.filter(
    (item) =>
      item.createdBy === "user" &&
      (item.creationSource === "web" || item.creationSource === "mobile") &&
      !item.senderThreadId &&
      !item.linkedSender &&
      !item.scheduledTaskId &&
      !item.context?.guest,
  );
  const originals = new Map<string, LegacyMessage[]>();
  const edits = new Map<string, { messageId: MessageId; text: string }>();
  const hiddenIds = new Set<MessageId>();
  const marker = "\n\nCorrection to my earlier message:\n";
  for (const item of human.toSorted(
    (a, b) =>
      DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt) ||
      (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity),
  )) {
    const match = item.text.indexOf(marker);
    if (
      match > 0 &&
      item.creationSource === "web" &&
      item.attachments.length === 0 &&
      !item.context
    ) {
      const quoted = item.text.slice(0, match);
      const targets = originals.get(quoted);
      const target = targets?.length === 1 ? targets[0] : undefined;
      const text = item.text.slice(match + marker.length);
      if (target && text.trim() && !text.includes(marker)) {
        edits.set(target.messageId, { messageId: item.messageId, text });
        hiddenIds.add(item.messageId);
        continue;
      }
    }
    if (!item.text.trim() || collectComposerContextReferences(item.text).length > 0) continue;
    const quote = item.text.replace(/^/gm, "> ");
    const previous = originals.get(quote);
    if (previous) previous.push(item);
    else originals.set(quote, [item]);
  }
  return { edits, hiddenIds };
}

function editDelivery(
  item: UserItem | undefined,
  run: OrchestrationV2Run | undefined,
  turn: OrchestrationV2ProviderTurn | undefined,
) {
  if (run?.status === "queued") return "queued";
  if (item?.inputIntent === "steer" || item?.inputIntent === "promoted_queued_to_steer") {
    if (item.status === "completed") return "delivered";
    if (item.status === "failed" || item.status === "cancelled" || item.status === "interrupted") {
      return "failed";
    }
  } else {
    if (turn?.promptDropped) return "failed";
    if (turn?.startedAt && (turn.status === "running" || turn.status === "completed")) {
      return "delivered";
    }
  }
  if (run?.status === "failed" || run?.status === "cancelled" || run?.status === "interrupted") {
    return "failed";
  }
  return null;
}

type SendEdit = (
  text: string,
  attempt: EditAttempt,
) => Promise<"accepted" | "rejected" | "unconfirmed">;

export const SentMessageEditsContext = createContext<ReturnType<typeof useSentMessageEdits> | null>(
  null,
);

export function useSentMessageEdits(
  thread: ScopedThreadRef | null,
  visible: ReadonlyArray<ThreadStructureVisibleTurnItem>,
  turnItems: ReadonlyArray<ThreadStructureTurnItem> | undefined,
  runs: ReadonlyArray<OrchestrationV2Run> | undefined,
  messages: ReadonlyArray<OrchestrationV2ConversationMessage> | undefined,
  providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn> | undefined,
  send: SendEdit,
) {
  const key = JSON.stringify(["slub-sent-message-edits", thread?.environmentId, thread?.threadId]);
  const edits = useSyncExternalStore(
    subscribe,
    () => (thread ? read(key) : empty),
    () => empty,
  );
  return useMemo(() => {
    const items = new Map<MessageId, ProjectedUser>();
    for (const row of visible) {
      if (row.item.type === "user_message") {
        items.set(row.item.messageId, { item: row.item, visibility: row.visibility });
      }
    }
    for (const item of turnItems ?? []) {
      if (item.type !== "user_message") continue;
      if (!items.has(item.messageId)) items.set(item.messageId, { item, visibility: "local" });
    }
    const runByMessage = new Map(runs?.map((run) => [run.userMessageId, run]));
    const legacyCandidates: LegacyMessage[] = [];
    for (const row of items.values()) {
      if (row.visibility === "local") {
        legacyCandidates.push({ ...row.item, createdAt: row.item.startedAt ?? row.item.updatedAt });
      }
    }
    // Queued submissions carry a conversation message before a timeline item exists.
    for (const message of messages ?? []) {
      if (
        message.role === "user" &&
        message.threadId === thread?.threadId &&
        !items.has(message.id)
      ) {
        legacyCandidates.push({ ...message, messageId: message.id });
      }
    }
    const legacy = legacyEdits(legacyCandidates);
    const hiddenIds = legacy.hiddenIds;
    const rootTurnByRun = new Map<RunId, OrchestrationV2ProviderTurn>();
    const runByAttempt = new Map(runs?.map((run) => [run.activeAttemptId, run]));
    for (const turn of providerTurns ?? []) {
      if (turn.runAttemptId === null) continue;
      const run = runByAttempt.get(turn.runAttemptId);
      if (run?.rootNodeId !== turn.nodeId) continue;
      if ((rootTurnByRun.get(run.id)?.ordinal ?? 0) < turn.ordinal) {
        rootTurnByRun.set(run.id, turn);
      }
    }
    for (const { attempt, previousIds } of Object.values(edits)) {
      hiddenIds.add(attempt.messageId);
      for (const id of previousIds) hiddenIds.add(id);
    }
    return {
      edits,
      legacy: legacy.edits,
      hiddenIds,
      status: (id: MessageId) => {
        const run = runByMessage.get(id);
        return editDelivery(items.get(id)?.item, run, run ? rootTurnByRun.get(run.id) : undefined);
      },
      save: (id: string, edit: SavedEdit) => storeSentMessageEdit(key, id, edit),
      finish: (id: string, attempt: EditAttempt, phase: EditAttempt["phase"]) =>
        finishEdit(key, id, attempt, phase),
      send,
    };
  }, [edits, key, messages, providerTurns, runs, send, thread?.threadId, turnItems, visible]);
}
