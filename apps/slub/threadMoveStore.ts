import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import type { SlubThreadMoveInput, SlubThreadMoveResult } from "./threadMoveContract.ts";

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// Added to `serverEnvironment` by the overlay at build time; the unmodified source lacks it.
const slubCommands = serverEnvironment as unknown as {
  readonly slubThreadMove: AtomCommand<
    EnvironmentInput<SlubThreadMoveInput>,
    SlubThreadMoveResult,
    unknown
  >;
};

/** The thread the "Move to project…" picker is open for, or null when it is closed. */
export type MoveThreadTarget = {
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly projectId: string;
};

let current: MoveThreadTarget | null = null;
const listeners = new Set<() => void>();

function publish(next: MoveThreadTarget | null) {
  current = next;
  for (const listener of listeners) listener();
}

export function openMoveThreadDialog(target: MoveThreadTarget) {
  publish(target);
}

export function closeMoveThreadDialog() {
  publish(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMoveThreadTarget(): MoveThreadTarget | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

const options = { reportFailure: false, reportDefect: false } as const;

export function moveThread(threadRef: ScopedThreadRef, projectId: string) {
  return runAtomCommand(
    appAtomRegistry,
    slubCommands.slubThreadMove,
    { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId, projectId } },
    options,
  );
}

export function undoThreadMove(threadRef: ScopedThreadRef) {
  return runAtomCommand(
    appAtomRegistry,
    slubCommands.slubThreadMove,
    { environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId, undo: true } },
    options,
  );
}
