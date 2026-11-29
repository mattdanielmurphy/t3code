import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SlubDefaultsInfo, SlubPromoteDefaultResult } from "./defaultsContract.ts";
import { useEffect, useSyncExternalStore } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { formatEnvironmentQueryError } from "../web/src/state/query";
import { serverEnvironment } from "../web/src/state/server";

export interface SlubDefaultsSnapshot {
  /** True only when the connected server's machine owns the Slub checkout. */
  readonly owner: boolean;
  /** Slub's current defaults.json, which can be newer than the build the app runs. */
  readonly live: Readonly<Record<string, unknown>>;
}

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// The two commands are added to `serverEnvironment` by the overlay when the web app is built, so
// the unmodified source this file typechecks against does not know them yet.
const slubCommands = serverEnvironment as unknown as {
  readonly slubDefaultsInfo: AtomCommand<EnvironmentInput<{}>, SlubDefaultsInfo, unknown>;
  readonly slubPromoteDefault: AtomCommand<
    EnvironmentInput<{ readonly key: string; readonly value: unknown }>,
    SlubPromoteDefaultResult,
    unknown
  >;
};

const NOT_OWNER: SlubDefaultsSnapshot = { owner: false, live: {} };
const RETRY_AFTER_FAILURE_MS = 5 * 60_000;

let snapshot = NOT_OWNER;
const listeners = new Set<() => void>();
const requested = new Map<EnvironmentId, number>();

function publish(next: SlubDefaultsSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Asks the server once per environment; a server without the method just stays non-owner. */
export function loadSlubDefaults(environmentId: EnvironmentId): void {
  const asked = requested.get(environmentId);
  if (asked !== undefined && asked + RETRY_AFTER_FAILURE_MS > Date.now()) return;
  requested.set(environmentId, Number.POSITIVE_INFINITY);
  void runAtomCommand(
    appAtomRegistry,
    slubCommands.slubDefaultsInfo,
    { environmentId, input: {} },
    { reportFailure: false, reportDefect: false },
  ).then((result) => {
    if (result._tag === "Success") {
      publish({ owner: result.value.owner, live: result.value.defaults });
    } else requested.set(environmentId, Date.now());
  });
}

export type PromoteOutcome =
  | {
      readonly ok: true;
      readonly committed: boolean;
      readonly pushed: boolean;
      readonly note?: string;
    }
  | { readonly ok: false; readonly message: string };

/** Records `value` as Slub's default for `key` on the owner's checkout. */
export async function promoteSlubDefault(
  environmentId: EnvironmentId,
  key: string,
  value: unknown,
): Promise<PromoteOutcome> {
  const result = await runAtomCommand(
    appAtomRegistry,
    slubCommands.slubPromoteDefault,
    { environmentId, input: { key, value } },
    { reportFailure: false, reportDefect: false },
  );
  if (result._tag !== "Success") {
    return { ok: false, message: formatEnvironmentQueryError(result.cause) };
  }
  publish({ owner: true, live: result.value.defaults });
  const note = result.value.commitError ?? result.value.pushError;
  return {
    ok: true,
    committed: result.value.committed,
    pushed: result.value.pushed,
    ...(note === undefined ? {} : { note }),
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSlubDefaults(environmentId: EnvironmentId | null): SlubDefaultsSnapshot {
  useEffect(() => {
    if (environmentId !== null) loadSlubDefaults(environmentId);
  }, [environmentId]);
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => NOT_OWNER,
  );
}
