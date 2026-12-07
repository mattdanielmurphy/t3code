import * as Effect from "effect/Effect";
import type * as ServerSettings from "../server/src/serverSettings.ts";
import {
  classifyAutoEffort,
  fallbackDecision,
  localAutoEffortDecision,
  type AutoEffortClassifierInput,
  type AutoEffortDecision,
} from "./autoEffortClassifier.ts";
import { makeClassifierKeyReader } from "./classifierKeysServer.ts";

/**
 * The Auto tier classifier the Orchestrator calls at send time. It reads the Groq or OpenRouter
 * key saved for dictation (Settings → Voice), including keys kept in a vault. Built once with the
 * Orchestrator; it needs no service of its own, so the Orchestrator's layer requirements do not
 * change (a missing secret resolver only means vault keys are skipped).
 */
export const makeSlubAutoEffortClassifier = Effect.fn("SlubAutoEffort.make")(function* (
  settings: ServerSettings.ServerSettingsService["Service"],
) {
  const readKeys = yield* makeClassifierKeyReader(settings);

  return (input: AutoEffortClassifierInput): Effect.Effect<AutoEffortDecision> => {
    const local = localAutoEffortDecision(input);
    const decide =
      local !== null
        ? Effect.succeed(local)
        : readKeys().pipe(
            Effect.flatMap((keys) =>
              Effect.promise(() => classifyAutoEffort({ ...input, keys: async () => keys })),
            ),
            Effect.orElseSucceed(() => fallbackDecision(input, "error")),
          );
    return decide.pipe(
      Effect.tap((decision) =>
        Effect.logInfo("Auto thinking tier").pipe(
          Effect.annotateLogs({
            tier: decision.tier,
            reason: decision.reason,
            source: decision.source,
            provider: decision.provider ?? "none",
            ms: decision.ms,
            ...(decision.failure === undefined ? {} : { failure: decision.failure }),
          }),
        ),
      ),
    );
  };
});
