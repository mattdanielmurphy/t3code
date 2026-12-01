import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { formatEnvironmentQueryError } from "../web/src/state/query";
import { serverEnvironment } from "../web/src/state/server";
import { DEFAULT_LINK_BASE } from "./asanaLinks.ts";
import type {
  SlubAsanaChangeInput,
  SlubAsanaInput,
  SlubAsanaResult,
  SlubAsanaStateInput,
} from "./asanaContract.ts";

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// The command is added to `serverEnvironment` by the overlay when the web app is built, so the
// unmodified source this file typechecks against does not know it yet.
const slubCommands = serverEnvironment as unknown as {
  readonly slubAsana: AtomCommand<EnvironmentInput<SlubAsanaChangeInput>, SlubAsanaResult, unknown>;
  readonly slubAsanaState: AtomCommand<
    EnvironmentInput<SlubAsanaStateInput>,
    SlubAsanaResult,
    unknown
  >;
};

/** Link addresses the server has reported, so the app recognises its own cards' links. */
export const knownLinkBases = new Set<string>([DEFAULT_LINK_BASE]);

export type AsanaOutcome =
  | { readonly ok: true; readonly result: SlubAsanaResult }
  | { readonly ok: false; readonly message: string };

/** One Asana action on one environment's server. Failures come back as a message, never thrown. */
export async function asanaCall(
  environmentId: EnvironmentId,
  input: SlubAsanaInput,
): Promise<AsanaOutcome> {
  const options = { reportFailure: false, reportDefect: false };
  // Reading what Asana looks like needs only read scope; every other action needs settings-write.
  const result =
    input.action === "state"
      ? await runAtomCommand(
          appAtomRegistry,
          slubCommands.slubAsanaState,
          { environmentId, input },
          options,
        )
      : await runAtomCommand(
          appAtomRegistry,
          slubCommands.slubAsana,
          { environmentId, input },
          options,
        );
  if (result._tag !== "Success") {
    return { ok: false, message: formatEnvironmentQueryError(result.cause) };
  }
  knownLinkBases.add(result.value.linkBase);
  return { ok: true, result: result.value };
}

/** A thread's Asana picture: its project's board and its card. */
export type ThreadAsanaState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly result: SlubAsanaResult };

const LOADING: ThreadAsanaState = { status: "loading" };
const UNAVAILABLE: ThreadAsanaState = { status: "unavailable" };
/** A thread's card can change on the server without a push, so an older entry is read again. */
const FRESH_MS = 30_000;

const entries = new Map<string, { state: ThreadAsanaState; fetchedAt: number }>();
const listeners = new Set<() => void>();
const inFlight = new Set<string>();

const keyOf = (environmentId: string, threadId: string) => `${environmentId}\u0000${threadId}`;

function publish(key: string, state: ThreadAsanaState, fetchedAt: number) {
  entries.set(key, { state, fetchedAt });
  for (const listener of listeners) listener();
}

/** Reads the thread's card and board from its server, unless a recent read is still good. */
export async function refreshThreadAsana(
  ref: { readonly environmentId: EnvironmentId; readonly threadId: string },
  projectId: string,
  options: { readonly force?: boolean; readonly now?: number } = {},
): Promise<void> {
  const key = keyOf(ref.environmentId, ref.threadId);
  const now = options.now ?? performance.now();
  const known = entries.get(key);
  if (inFlight.has(key)) return;
  if (!options.force && known !== undefined && now - known.fetchedAt < FRESH_MS) return;
  inFlight.add(key);
  if (known === undefined) publish(key, LOADING, now);
  const outcome = await asanaCall(ref.environmentId, {
    action: "state",
    projectId,
    threadId: ref.threadId,
  });
  inFlight.delete(key);
  // A server without the Asana method (an older or remote one) just shows nothing.
  publish(key, outcome.ok ? { status: "ready", result: outcome.result } : UNAVAILABLE, now);
}

/** Stores a result the caller already holds, such as the one a link or unlink answered with. */
export function setThreadAsana(
  ref: { readonly environmentId: EnvironmentId; readonly threadId: string },
  result: SlubAsanaResult,
): void {
  publish(keyOf(ref.environmentId, ref.threadId), { status: "ready", result }, performance.now());
}

/** Whether the thread's last read showed Asana connected and a board on its project. */
export function hasAsanaBoard(ref: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
}): boolean {
  const state = entries.get(keyOf(ref.environmentId, ref.threadId))?.state;
  return state?.status === "ready" && state.result.connected && state.result.boardUrl !== null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThreadAsana(
  ref: { readonly environmentId: EnvironmentId; readonly threadId: string } | null,
): ThreadAsanaState {
  const key = ref === null ? null : keyOf(ref.environmentId, ref.threadId);
  return useSyncExternalStore(
    subscribe,
    () => (key === null ? UNAVAILABLE : (entries.get(key)?.state ?? LOADING)),
    () => UNAVAILABLE,
  );
}
