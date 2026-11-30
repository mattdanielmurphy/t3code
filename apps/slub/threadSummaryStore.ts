import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { formatEnvironmentQueryError } from "../web/src/state/query";
import { serverEnvironment } from "../web/src/state/server";
import type { SlubThreadSummaryResult } from "./threadSummaryContract.ts";

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// The command is added to `serverEnvironment` by the overlay when the web app is built, so the
// unmodified source this file typechecks against does not know it yet.
const slubCommands = serverEnvironment as unknown as {
  readonly slubThreadSummary: AtomCommand<
    EnvironmentInput<{ readonly threadId: string }>,
    SlubThreadSummaryResult,
    unknown
  >;
};

export type ThreadSummaryView =
  | { readonly status: "closed" }
  | { readonly status: "loading"; readonly title: string }
  | { readonly status: "error"; readonly title: string; readonly message: string }
  | { readonly status: "ready"; readonly title: string; readonly result: SlubThreadSummaryResult };

const CLOSED: ThreadSummaryView = { status: "closed" };
let view: ThreadSummaryView = CLOSED;
let generation = 0;
const listeners = new Set<() => void>();

function publish(next: ThreadSummaryView) {
  view = next;
  for (const listener of listeners) listener();
}

/** Opens the summary dialog and fetches the summary; it is never part of a thread snapshot. */
export async function openThreadSummary(
  ref: { readonly environmentId: EnvironmentId; readonly threadId: string },
  title: string,
): Promise<void> {
  const mine = ++generation;
  publish({ status: "loading", title });
  const result = await runAtomCommand(
    appAtomRegistry,
    slubCommands.slubThreadSummary,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId } },
    { reportFailure: false, reportDefect: false },
  );
  // A newer open, or a close, while this was in flight wins.
  if (mine !== generation) return;
  publish(
    result._tag === "Success"
      ? { status: "ready", title, result: result.value }
      : { status: "error", title, message: formatEnvironmentQueryError(result.cause) },
  );
}

export function closeThreadSummary(): void {
  generation++;
  publish(CLOSED);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThreadSummaryView(): ThreadSummaryView {
  return useSyncExternalStore(
    subscribe,
    () => view,
    () => CLOSED,
  );
}
