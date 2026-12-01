import type { SettingsSecretValue } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
// The package export of this file; apps/slub has no link to the package itself.
import * as SecretResolver from "../../packages/secret-provider-core/src/server/SecretResolver.ts";
import type * as ServerSettings from "../server/src/serverSettings.ts";
import { requireSettingsSecret } from "../server/src/secrets/settingsSecretValue.ts";
import {
  classifyAutoEffort,
  fallbackDecision,
  phraseDecision,
  type AutoEffortClassifierInput,
  type AutoEffortDecision,
  type AutoEffortProvider,
} from "./autoEffortClassifier.ts";

/** A key kept in a vault that does not answer this fast is skipped for this send. */
const KEY_READ_BUDGET = Duration.millis(500);

/**
 * The Auto tier classifier the Orchestrator calls at send time. It reads the Groq or OpenRouter
 * key saved for dictation (Settings → Voice), including keys kept in a vault. Built once with the
 * Orchestrator; it needs no service of its own, so the Orchestrator's layer requirements do not
 * change (a missing secret resolver only means vault keys are skipped).
 */
export const makeSlubAutoEffortClassifier = Effect.fn("SlubAutoEffort.make")(function* (
  settings: ServerSettings.ServerSettingsService["Service"],
) {
  const resolver = yield* Effect.serviceOption(SecretResolver.SecretResolver);
  const readKey = (provider: AutoEffortProvider) =>
    settings.getSettings.pipe(
      Effect.flatMap((value) => {
        // "groq" exists only in the build-time contracts edit, which the type checker cannot see.
        const source = (
          value.cloudSpeechCredentials as unknown as Partial<
            Record<AutoEffortProvider, SettingsSecretValue>
          >
        )[provider];
        if (!source) return Effect.succeed(null);
        if (typeof source === "string") return Effect.succeed(source);
        return Option.isSome(resolver)
          ? requireSettingsSecret(resolver.value, source).pipe(
              Effect.map((key): string | null => key),
            )
          : Effect.succeed(null);
      }),
      Effect.timeoutOrElse({ duration: KEY_READ_BUDGET, orElse: () => Effect.succeed(null) }),
      Effect.orElseSucceed(() => null),
    );

  return (input: AutoEffortClassifierInput): Effect.Effect<AutoEffortDecision> => {
    const phrase = phraseDecision(input.text);
    if (phrase !== null) return Effect.succeed(phrase);
    return Effect.all({ groq: readKey("groq"), openrouter: readKey("openrouter") }).pipe(
      // classifyAutoEffort never rejects and keeps its own time budget.
      Effect.flatMap((keys) =>
        Effect.promise(() => classifyAutoEffort({ ...input, keys: async () => keys })),
      ),
      Effect.orElseSucceed(() => fallbackDecision(input.text, "error")),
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
