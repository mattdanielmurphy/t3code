import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { formatEnvironmentQueryError } from "../web/src/state/query";
import { serverEnvironment } from "../web/src/state/server";
import type {
  SlubChainSeedInput,
  SlubChainSeedResult,
  SlubChainUndoResult,
} from "./chainRotationContract.ts";

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// The commands are added to `serverEnvironment` by the overlay when the web app is built, so the
// unmodified source this file typechecks against does not know them yet.
const slubCommands = serverEnvironment as unknown as {
  readonly slubChainSeed: AtomCommand<
    EnvironmentInput<SlubChainSeedInput>,
    SlubChainSeedResult,
    unknown
  >;
  readonly slubChainUndo: AtomCommand<
    EnvironmentInput<SlubChainSeedInput>,
    SlubChainUndoResult,
    unknown
  >;
};

export type ChainRotationRef = {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly runId: string;
};

export type ChainRotationOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

const options = { reportFailure: false, reportDefect: false } as const;

/** Fetched on demand when the divider opens; the seed is never part of a thread snapshot. */
export async function fetchChainSeed(
  ref: ChainRotationRef,
): Promise<ChainRotationOutcome<SlubChainSeedResult>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    slubCommands.slubChainSeed,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId, runId: ref.runId } },
    options,
  );
  return result._tag === "Success"
    ? { ok: true, value: result.value }
    : { ok: false, message: formatEnvironmentQueryError(result.cause) };
}

export async function undoChainRotation(
  ref: ChainRotationRef,
): Promise<ChainRotationOutcome<SlubChainUndoResult>> {
  const result = await runAtomCommand(
    appAtomRegistry,
    slubCommands.slubChainUndo,
    { environmentId: ref.environmentId, input: { threadId: ref.threadId, runId: ref.runId } },
    options,
  );
  return result._tag === "Success"
    ? { ok: true, value: result.value }
    : { ok: false, message: formatEnvironmentQueryError(result.cause) };
}
