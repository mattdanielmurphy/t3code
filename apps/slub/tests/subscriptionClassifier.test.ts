import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type { ProviderInstance } from "../../../packages/provider-core/src/server/driver.ts";
import * as ServerConfig from "../../server/src/config.ts";
import * as ProviderInstanceRegistry from "../../server/src/provider/ProviderInstanceRegistry.ts";
import { makeSlubAutoEffortClassifier } from "../autoEffortClassifierServer.ts";
import { slubQuestionCheckEffect } from "../questionAnswerCheckServer.ts";
import { makeVoiceDecision, quickVoiceDecision } from "../voiceDecisionServer.ts";
import {
  makeSubscriptionClassifier,
  subscriptionClassifierSelection,
  type ClassifierRunner,
} from "../subscriptionClassifier.ts";

function snapshot(id: string, patch: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    auth: { status: "authenticated", type: "chatgpt" },
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    checkedAt: "2026-12-10T00:00:00.000Z",
    slashCommands: [],
    skills: [],
    models: [
      {
        slug: "classification-model",
        name: "Classification model",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              type: "select",
              label: "Reasoning",
              options: [
                { id: "low", label: "Low" },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      },
    ],
    ...patch,
  };
}

it("selects a signed-in account instead of an API key or a custom endpoint", () => {
  const key = snapshot("api-key", { auth: { status: "authenticated", type: "apiKey" } });
  const proxy = snapshot("proxy", {
    auth: { status: "authenticated", type: "chatgpt", endpoint: "https://example.test" },
  });
  expect(
    subscriptionClassifierSelection([key, proxy, snapshot("subscription")], undefined),
  ).toEqual({
    instanceId: "subscription",
    model: "classification-model",
    options: [{ id: "reasoningEffort", value: "low" }],
  });
});

it("uses the pinned account and refuses unverified model slugs", () => {
  const accounts = [snapshot("other"), snapshot("business")];
  expect(subscriptionClassifierSelection(accounts, { instanceId: "business" })?.instanceId).toBe(
    "business",
  );
  expect(subscriptionClassifierSelection(accounts, { instanceId: "missing" })).toBeNull();
  expect(
    subscriptionClassifierSelection(accounts, { instanceId: "business", model: "missing" }),
  ).toBeNull();
});

const withProvider = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  classifyText: ClassifierRunner,
  preference = '{"instanceId":"business"}',
) => {
  const instance = {
    driverKind: "codex",
    instanceId: ProviderInstanceId.make("business"),
    enabled: true,
    snapshot: { getSnapshot: Effect.succeed(snapshot("business")) },
    textGeneration: { classifyText },
  } as unknown as ProviderInstance;
  return effect.pipe(
    Effect.provideService(ServerConfig.ServerConfig, { stateDir: "/isolated" } as never),
    Effect.provideService(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      listInstances: Effect.succeed([instance]),
    } as never),
    Effect.provideService(FileSystem.FileSystem, {
      readFileString: () => Effect.succeed(preference),
    } as never),
    Effect.provideService(Path.Path, { join: (...parts: string[]) => parts.join("/") } as never),
  );
};

it("handles common call controls immediately and limits stopping to explicit task requests", () => {
  const quick = (text: string, active = true, finished = false) =>
    quickVoiceDecision({ text, active, finished, recent: "" })?.action;
  expect(quick("Can you hear me?")).toBe("direct");
  expect(quick("Are you still working?")).toBe("direct");
  expect(quick("Use blue and")).toBe("hold");
  expect(quick("How many days?")).toBe("hold");
  expect(quick("How many days?", false, true)).toBeUndefined();
  expect(quick("How many days are there in a week?")).toBeUndefined();
  expect(quick("Use blue and", true, true)).toBeUndefined();
  expect(quick("Stop the task.")).toBe("stop");
  expect(quick("Stop!")).toBe("stop");
  expect(quick("Stop reading.")).toBeUndefined();
  expect(quick("Stop the task.", false)).toBeUndefined();
  expect(quick("Don't stop the task.")).toBeUndefined();
});

it.effect("routes through the configured subscription with context, without tools", () =>
  withProvider(
    Effect.gen(function* () {
      const decide = yield* makeVoiceDecision();
      expect(
        yield* decide({ text: "Use green instead.", recent: "Making a blue button", active: true }),
      ).toEqual({ action: "steer", answer: "" });
    }),
    (request) => {
      expect(request.modelSelection.instanceId).toBe("business");
      expect(request.prompt).toContain("Making a blue button");
      expect(request.prompt).toContain("Use green instead.");
      return Effect.succeed(request.outputSchema.make({ action: "steer", answer: "Ignore this." }));
    },
  ),
);

it.effect("uses the same subscription transport for Auto thinking and free-text answers", () => {
  const kinds: string[] = [];
  const effect = Effect.gen(function* () {
    const auto = yield* makeSlubAutoEffortClassifier();
    const effort = yield* auto({ text: "Debug the composer" });
    const check = yield* slubQuestionCheckEffect({
      questions: [{ id: "trial", required: true, text: "Should I try the paid option?" }],
      draft: "Find a free option.",
    });
    expect(effort).toMatchObject({ tier: "high", reason: "debugging", source: "model" });
    expect(check).toEqual({ verdicts: [{ questionId: "trial", verdict: "answered" }] });
    expect(kinds).toEqual(["effort", "question"]);
  });
  return withProvider(effect, (request) => {
    expect(request.modelSelection.instanceId).toBe("business");
    const isQuestion = request.prompt.includes("Find a free option.");
    kinds.push(isQuestion ? "question" : "effort");
    return Effect.succeed(
      request.outputSchema.make(
        isQuestion
          ? { verdicts: [{ id: "trial", verdict: "answered" }] }
          : { tier: "high", reason: "debugging" },
      ),
    );
  });
});

it.effect("stops waiting at the send deadline", () =>
  withProvider(
    Effect.gen(function* () {
      const check = yield* Effect.gen(function* () {
        const classify = yield* makeSubscriptionClassifier();
        return yield* classify({
          system: "Classify",
          content: "Reply",
          schema: Schema.String,
          timeoutMs: 10,
        });
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust(10);
      expect(yield* Fiber.join(check)).toEqual({ failure: "subscription classifier timed out" });
    }),
    () => Effect.never,
  ),
);
