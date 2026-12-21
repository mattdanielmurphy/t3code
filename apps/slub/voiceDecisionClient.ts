import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import type { VoiceDecision, VoiceDecisionInput } from "./voiceDecisionContract";

const commands = serverEnvironment as unknown as {
  slubVoiceDecision: AtomCommand<
    { environmentId: EnvironmentId; input: VoiceDecisionInput },
    VoiceDecision | null,
    unknown
  >;
};

export async function decideVoiceTurn(
  environmentId: EnvironmentId,
  input: VoiceDecisionInput,
  signal: AbortSignal,
) {
  const result = await runAtomCommand(
    appAtomRegistry,
    commands.slubVoiceDecision,
    { environmentId, input },
    { reportFailure: false, signal },
  );
  return result._tag === "Success" ? result.value : null;
}
