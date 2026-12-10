import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  AUTO_EFFORT_CLASSIFIER_SYSTEM,
  buildClassifierPrompt,
  fallbackDecision,
  formatAutoEffortReason,
  localAutoEffortDecision,
  type AutoEffortClassifierInput,
  type AutoEffortDecision,
} from "./autoEffortClassifier.ts";
import { makeSubscriptionClassifier } from "./subscriptionClassifier.ts";

const AutoEffortOutput = Schema.Struct({
  tier: Schema.Literals(["low", "normal", "high", "top"]),
  reason: Schema.String,
});
const SUBSCRIPTION_EFFORT_TIMEOUT_MS = 6000;

export const makeSlubAutoEffortClassifier = Effect.fn("SlubAutoEffort.make")(function* () {
  const classify = yield* makeSubscriptionClassifier();

  const decide = Effect.fn("SlubAutoEffort.decide")(function* (
    input: AutoEffortClassifierInput,
  ): Effect.fn.Return<AutoEffortDecision> {
    const local = localAutoEffortDecision(input);
    if (local !== null) return local;
    const started = performance.now();
    const response = yield* classify({
      system: AUTO_EFFORT_CLASSIFIER_SYSTEM,
      content: buildClassifierPrompt(input),
      schema: AutoEffortOutput,
      timeoutMs: SUBSCRIPTION_EFFORT_TIMEOUT_MS,
    });
    const ms = Math.round(performance.now() - started);
    if ("failure" in response) return fallbackDecision(input, response.failure, ms);
    return {
      tier: response.value.tier,
      reason: formatAutoEffortReason(response.value.reason),
      source: "model",
      ms,
    };
  });

  return (input: AutoEffortClassifierInput) =>
    decide(input).pipe(
      Effect.tap((decision) =>
        Effect.logInfo("Auto thinking tier").pipe(
          Effect.annotateLogs({
            tier: decision.tier,
            reason: decision.reason,
            source: decision.source,
            provider: decision.source === "model" ? "codex-subscription" : "none",
            ms: decision.ms,
            ...(decision.failure === undefined ? {} : { failure: decision.failure }),
          }),
        ),
      ),
    );
});
