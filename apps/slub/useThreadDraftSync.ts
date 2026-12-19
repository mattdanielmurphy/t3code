import { useLayoutEffect } from "react";
import {
  AuthEnvironmentMaintainScope,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useComposerDraftStore } from "../web/src/composerDraftStore";
import {
  ensureInlineContextReferences,
  stripInlineContextReferences,
} from "../web/src/lib/composerContextReferences";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import {
  environmentSession,
  sessionHasScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../web/src/state/session";
import type { ThreadDraftExchange, ThreadDraftSnapshot } from "./threadDraftContract";
import { managedThreadDraftKeys } from "./threadDraftPersistence";
import { ThreadDraftReplica, type PendingThreadDraft } from "./threadDraftReplica";

const { slubThreadDraftExchange } = serverEnvironment as unknown as {
  slubThreadDraftExchange: AtomCommand<
    { environmentId: EnvironmentId; input: ThreadDraftExchange },
    ThreadDraftSnapshot,
    unknown
  >;
};

const pendingInMemory = new Map<string, PendingThreadDraft>();

function pendingDraft(key: string): PendingThreadDraft | null {
  const inMemory = pendingInMemory.get(key);
  if (inMemory) return inMemory;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value &&
      typeof value === "object" &&
      "text" in value &&
      typeof value.text === "string" &&
      "base" in value &&
      typeof value.base === "number" &&
      Number.isSafeInteger(value.base) &&
      "conflicted" in value &&
      typeof value.conflicted === "boolean"
    )
      return { text: value.text, base: value.base, conflicted: value.conflicted };
  } catch {
    // Storage may be disabled for an embedded client.
  }
  return null;
}

function install(ref: ScopedThreadRef, sessionId: string) {
  const threadKey = scopedThreadKey(ref);
  const session = environmentSession.sessionStateAtom(ref.environmentId);
  const authorized = () => {
    const state = appAtomRegistry.get(session);
    return (
      sessionHasScope(state, AuthEnvironmentMaintainScope) &&
      AsyncResult.getOrElse(state, () => null)?.sessionId === sessionId
    );
  };
  const readPrompt = () => useComposerDraftStore.getState().getComposerDraft(ref)?.prompt ?? "";
  const read = () => {
    const prompt = stripInlineContextReferences(readPrompt());
    return prompt.trim() === "" ? "" : prompt;
  };
  let lastText = read();
  let replica: ThreadDraftReplica | null = null;
  let pendingKey: string | null = null;
  let retry: PendingThreadDraft | null = null;
  let active = true;
  let editedBeforeSnapshot = false;
  let busy = false;
  let applying = false;
  let editTimer: ReturnType<typeof setTimeout> | undefined;

  const persist = () => {
    if (pendingKey === null) return;
    try {
      if (replica?.pending) localStorage.setItem(pendingKey, JSON.stringify(replica.pending));
      else localStorage.removeItem(pendingKey);
      pendingInMemory.delete(pendingKey);
    } catch {
      if (replica?.pending) pendingInMemory.set(pendingKey, replica.pending);
      else pendingInMemory.delete(pendingKey);
    }
  };
  const apply = (text: string, persistManagedState = false) => {
    if (!persistManagedState && read() === text) return;
    applying = true;
    try {
      const prompt = readPrompt();
      // Keep references to files, snapshots and other context with the local composer.
      const next =
        read() === text
          ? prompt
          : ensureInlineContextReferences(text, collectComposerContextReferences(prompt));
      useComposerDraftStore.getState().setPrompt(ref, next);
    } finally {
      applying = false;
    }
  };
  const flush = async () => {
    if (!authorized() || busy) return;
    busy = true;
    const sent = retry ?? (replica?.write ? replica.pending : null);
    retry = sent;
    try {
      const result = await runAtomCommand(
        appAtomRegistry,
        slubThreadDraftExchange,
        {
          environmentId: ref.environmentId,
          input: {
            threadId: ref.threadId,
            sessionId,
            ...(sent ? { write: { revision: sent.base, text: sent.text } } : {}),
          },
        },
        { reportFailure: false, reportDefect: false },
      );
      if (!active || !authorized() || result._tag !== "Success") return;
      retry = null;
      const snapshot = result.value;
      const initial = replica === null;
      if (replica) {
        replica.receive(snapshot, sent);
      } else {
        pendingKey = `slub:thread-draft:v1:${JSON.stringify([snapshot.owner, threadKey])}`;
        const local = read();
        let pending = pendingDraft(pendingKey);
        // Preserve typing that arrived while the first snapshot was in flight.
        if (editedBeforeSnapshot) {
          pending =
            local === snapshot.text
              ? null
              : { text: local, base: snapshot.revision, conflicted: snapshot.revision !== 0 };
        }
        replica = new ThreadDraftReplica(snapshot, pending, local);
        managedThreadDraftKeys.add(threadKey);
      }
      persist();
      apply(replica.text, initial);
    } catch {
      // A compatible server/session can resume the pending write on the next exchange.
    } finally {
      busy = false;
    }
  };

  const stop = useComposerDraftStore.subscribe(() => {
    const text = read();
    if (text === lastText) return;
    lastText = text;
    if (applying) return;
    if (replica) replica.edit(text);
    else editedBeforeSnapshot = true;
    persist();
    clearTimeout(editTimer);
    editTimer = setTimeout(() => void flush(), 180);
  });
  const onBlur = () => void flush();
  const poll = setInterval(onBlur, 1_000);
  window.addEventListener("blur", onBlur);
  window.addEventListener("pagehide", onBlur);
  void flush();
  return () => {
    stop();
    active = false;
    clearInterval(poll);
    clearTimeout(editTimer);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("pagehide", onBlur);
    if (replica) {
      if (replica.write) void flush();
      // Keep the managed copy out of the next route or authentication session.
      apply("");
      managedThreadDraftKeys.delete(threadKey);
    }
  };
}

export function useThreadDraftSync(ref: ScopedThreadRef | null) {
  const environmentId = ref?.environmentId ?? null;
  const threadId = ref?.threadId ?? null;
  const sessionId = useEnvironmentSessionId(environmentId);
  const allowed = useEnvironmentScope(environmentId, AuthEnvironmentMaintainScope);
  useLayoutEffect(() => {
    if (!slubThreadDraftExchange || !environmentId || !threadId || !allowed || !sessionId) return;
    return install(scopeThreadRef(environmentId, threadId), sessionId);
  }, [environmentId, threadId, allowed, sessionId]);
}
