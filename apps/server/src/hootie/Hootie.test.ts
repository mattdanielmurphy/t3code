import { assert, expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  HOOTIE_ASK_TTL_MS,
  MessageId,
  type MilestoneEvent,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  parseHootieMention,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as HootieHandlers from "../mcp/toolkits/hootie/handlers.ts";
import { HootieToolkit } from "../mcp/toolkits/hootie/tools.ts";
import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as OrchestrationMilestones from "../milestones/OrchestrationMilestones.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { decideHootieCommand, HOOTIE_FAILURE } from "./HootieDecider.ts";
import * as HootieReplyTokens from "./HootieReplyTokens.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("An ask to Hootie must never start the thread's agent"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const pilotThread = ThreadId.make("thread:hootie-pilot");
const otherThread = ThreadId.make("thread:hootie-other");
const hootieSession = "session:hootie";
const pilot = { threadIds: [pilotThread], clientSessionIds: [hootieSession] };

const layerDatabase = SqlitePersistence.layerMemory;
const layerCore = OrchestrationMilestones.layer.pipe(
  Layer.provideMerge(MilestoneHub.layer),
  Layer.provideMerge(HootieReplyTokens.layerTest),
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
      EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry(
        { name: "hootie" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
    ),
  ),
);

const scope = (
  client: McpInvocationContext.McpClientCaller | undefined,
  thread?: McpInvocationContext.McpThreadCaller,
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:hootie"),
  requestNamespace: "hootie",
  thread,
  client,
  capabilities: new Set(["orchestration" as const]),
  issuedAt: 0,
});

const hootie = scope({ sessionId: hootieSession, label: "ChatGPT", access: "full-access" });

const createThread = (threadId: ThreadId) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("project:hootie"),
      title: "Hootie pilot",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    }),
  );

/** Dispatches, then hands every event the command stored to the milestone feeder. */
const dispatchAndFeed = (
  command: Parameters<Orchestrator.OrchestratorV2["Service"]["dispatch"]>[0],
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const feeder = yield* OrchestrationMilestones.OrchestrationMilestones;
    const result = yield* orchestrator.dispatch(command);
    yield* Effect.forEach(result.storedEvents, ({ event }) => feeder.handle(event), {
      discard: true,
    });
    return result;
  });

const ask = (threadId: ThreadId, askId: string, text: string) =>
  dispatchAndFeed({
    type: "thread.hootie.ask",
    commandId: CommandId.make(`ask:${askId}`),
    threadId,
    askId: MessageId.make(askId),
    text,
  });

const hootieEvents = Effect.flatMap(MilestoneHub.MilestoneHub, (hub) =>
  Effect.map(
    hub.recent({ filter: { types: ["thread.hootie_addressed"] } }),
    (page) =>
      page.events as ReadonlyArray<Extract<MilestoneEvent, { type: "thread.hootie_addressed" }>>,
  ),
);

const answerAs = (
  caller: McpInvocationContext.McpInvocationScope,
  input: { threadId: ThreadId; askId: string; replyToken: string; text: string },
) =>
  Effect.gen(function* () {
    const toolkit = yield* HootieToolkit;
    const results = yield* toolkit
      .handle("t3_hootie_answer", { ...input, askId: MessageId.make(input.askId) })
      .pipe(Stream.unwrap, Stream.runCollect);
    return results.at(-1)!;
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(HootieHandlers.layer).pipe(
        Layer.provideMerge(Layer.succeed(McpInvocationContext.McpInvocationContext, caller)),
      ),
    ),
  );

const layerTest = layerCore.pipe(
  Layer.provideMerge(ServerSettings.layerTest({ hootiePilot: pilot })),
);

it.effect(
  "routes an owner's @Hootie ask to one event and Hootie's answer back, never to the agent",
  () =>
    Effect.gen(function* () {
      yield* createThread(pilotThread);
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* ask(pilotThread, "ask:1", "reply with one random word");

      const events = yield* hootieEvents;
      assert.lengthOf(events, 1);
      const event = events[0]!;
      expect(event).toMatchObject({
        threadId: pilotThread,
        askId: "ask:1",
        text: "reply with one random word",
        actor: { type: "user" },
      });

      // A wrong token, another sign-in, a thread's own agent, and a thread outside the pilot fail.
      const good = { threadId: pilotThread, askId: "ask:1", text: "Plum." };
      const wrongToken = yield* answerAs(hootie, { ...good, replyToken: "AAAA" });
      expect(wrongToken.isFailure).toBe(true);
      const stranger = yield* answerAs(
        scope({ sessionId: "session:other-chat", label: "ChatGPT", access: "full-access" }),
        { ...good, replyToken: event.replyToken },
      );
      expect(stranger.isFailure).toBe(true);
      const agent = yield* answerAs(
        scope(undefined, {
          threadId: pilotThread,
          providerSessionId: "provider:agent",
          providerInstanceId: instanceId,
        }),
        { ...good, replyToken: event.replyToken },
      );
      expect(agent.isFailure).toBe(true);
      const readOnly = yield* answerAs(
        scope({ sessionId: hootieSession, label: "ChatGPT", access: "read-only" }),
        { ...good, replyToken: event.replyToken },
      );
      expect(readOnly.isFailure).toBe(true);

      // Hootie's answer lands once; a retry replays and a different second answer changes nothing.
      const answered = yield* answerAs(hootie, { ...good, replyToken: event.replyToken });
      expect(answered.isFailure).toBe(false);
      expect(answered.result).toMatchObject({ status: "answered" });
      const again = yield* answerAs(hootie, {
        ...good,
        text: "Second answer",
        replyToken: event.replyToken,
      });
      expect(again.result).toMatchObject({ status: "already_answered" });

      const records = yield* projections.getThreadRecords(pilotThread, ["runs", "messages"]);
      expect(records.thread.hootie?.exchanges).toMatchObject([
        { id: "ask:1", text: "reply with one random word", answer: { text: "Plum." } },
      ]);
      // Neither the ask nor the answer became a thread message or started a run.
      expect(records.runs).toHaveLength(0);
      expect(records.messages).toHaveLength(0);
      // The answer did not wake Hootie again.
      expect(yield* hootieEvents).toHaveLength(1);

      const tokens = yield* HootieReplyTokens.HootieReplyTokens;
      expect(yield* tokens.verify(pilotThread, "ask:1", event.replyToken)).toBe(true);
      expect(yield* tokens.verify(pilotThread, "ask:2", event.replyToken)).toBe(false);
      expect(yield* tokens.verify(otherThread, "ask:1", event.replyToken)).toBe(false);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("refuses an answer to a thread outside the pilot even with a valid token", () =>
  Effect.gen(function* () {
    yield* createThread(otherThread);
    yield* ask(otherThread, "ask:other", "hello");
    const [event] = yield* hootieEvents;
    const refused = yield* answerAs(hootie, {
      threadId: otherThread,
      askId: "ask:other",
      replyToken: event!.replyToken,
      text: "Hi",
    });
    expect(refused.isFailure).toBe(true);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("stops answers once the pilot is emptied", () =>
  Effect.gen(function* () {
    yield* createThread(pilotThread);
    yield* ask(pilotThread, "ask:off", "hello");
    const [event] = yield* hootieEvents;
    const refused = yield* answerAs(hootie, {
      threadId: pilotThread,
      askId: "ask:off",
      replyToken: event!.replyToken,
      text: "Hi",
    });
    expect(refused.isFailure).toBe(true);
  }).pipe(
    Effect.provide(
      layerCore.pipe(
        Layer.provideMerge(
          ServerSettings.layerTest({ hootiePilot: { threadIds: [], clientSessionIds: [] } }),
        ),
      ),
    ),
  ),
);

const thread = {
  id: pilotThread,
  deletedAt: null,
  hootie: { exchanges: [] },
} as unknown as OrchestrationV2AppThread;

it("decides asks and answers: limits, lapses, duplicates and repeats", () => {
  const at = (ms: number) => DateTime.makeUnsafe(ms);
  const askCommand = (askId: string, text = "hi") => ({
    type: "thread.hootie.ask" as const,
    commandId: CommandId.make(`c:${askId}`),
    threadId: pilotThread,
    askId: MessageId.make(askId),
    text,
  });
  const answerCommand = (askId: string, text = "yo") => ({
    type: "thread.hootie.answer" as const,
    commandId: CommandId.make(`a:${askId}`),
    threadId: pilotThread,
    askId: MessageId.make(askId),
    text,
  });
  const decide = (
    current: OrchestrationV2AppThread,
    command: ReturnType<typeof askCommand> | ReturnType<typeof answerCommand>,
    now = 0,
  ) => decideHootieCommand({ thread: current, command, now: at(now) });

  expect(Result.getOrThrow(decide(thread, askCommand("a"))).hootie?.exchanges).toHaveLength(1);
  expect(decide(thread, askCommand("a", "   "))).toEqual(Result.fail(HOOTIE_FAILURE.askEmpty));
  expect(decide(thread, askCommand("a", "x".repeat(4_001)))).toEqual(
    Result.fail(HOOTIE_FAILURE.askTooLong),
  );
  let current = thread;
  for (const id of ["a", "b", "c"]) current = Result.getOrThrow(decide(current, askCommand(id)));
  expect(decide(current, askCommand("a"))).toEqual(Result.fail(HOOTIE_FAILURE.duplicate));
  expect(decide(current, askCommand("d"))).toEqual(Result.fail(HOOTIE_FAILURE.busy));
  // Lapsed asks stop counting as waiting, and their answers are refused.
  expect(Result.isSuccess(decide(current, askCommand("d"), HOOTIE_ASK_TTL_MS))).toBe(true);
  expect(decide(current, answerCommand("a"), HOOTIE_ASK_TTL_MS)).toEqual(
    Result.fail(HOOTIE_FAILURE.stale),
  );
  expect(decide(current, answerCommand("zzz"))).toEqual(Result.fail(HOOTIE_FAILURE.unknown));
  const answered = Result.getOrThrow(decide(current, answerCommand("a")));
  expect(Result.getOrThrow(decide(answered, answerCommand("a")))).toBe(answered);
  expect(decide(answered, answerCommand("a", "other"))).toEqual(
    Result.fail(HOOTIE_FAILURE.answered),
  );
});

it("treats only a leading, explicit @Hootie as an ask", () => {
  expect(parseHootieMention("@Hootie what's up?")).toBe("what's up?");
  expect(parseHootieMention("  @hootie: ping")).toBe("ping");
  expect(parseHootieMention("@HOOTIE, hi")).toBe("hi");
  expect(parseHootieMention("@Hootie")).toBeNull();
  expect(parseHootieMention("@Hootie   ")).toBeNull();
  expect(parseHootieMention("@Hootienanny hi")).toBeNull();
  expect(parseHootieMention("@Hootie-bot hi")).toBeNull();
  expect(parseHootieMention("hey @Hootie hi")).toBeNull();
  expect(parseHootieMention("Hootie hi")).toBeNull();
});
