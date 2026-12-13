import { describe, expect, it } from "vite-plus/test";
import {
  buildSeedText,
  canUndoRotation,
  decideRotation,
  freshSessionLabel,
  rotationSettings,
  withoutUndoneRotationRuns,
  SEED_SIDE_MAX_CHARS,
  type RotationFacts,
} from "../chainRotationContract.ts";
import { selectNewRuns } from "../threadSummaryContract.ts";

const NOW = 1_000_000_000_000;
const MINUTE = 60_000;

const facts = (overrides: Partial<RotationFacts> = {}): RotationFacts => ({
  enabled: true,
  idleMinutes: 60,
  minContextTokens: 40_000,
  nowMs: NOW,
  freshContext: undefined,
  steersRunningTurn: false,
  automatic: false,
  busy: false,
  sideChat: false,
  lastRun: { ordinal: 100, status: "completed", completedAtMs: NOW - 90 * MINUTE },
  summary: { text: "Working on the chain feature.", throughRunOrdinal: 100 },
  reportedContextTokens: 90_000,
  transcriptChars: 0,
  ...overrides,
});

describe("decideRotation", () => {
  it("keeps a cold session until its summary covers the latest completed run", () => {
    const runs = Array.from({ length: 100 }, (_, index) => ({
      id: String(index + 1),
      ordinal: index + 1,
      status: "completed",
    }));
    const through = (throughRunOrdinal: number) =>
      decideRotation(facts({ summary: { text: "Earlier work", throughRunOrdinal } }));
    expect(through(selectNewRuns(runs, -1).at(-1)!.ordinal)).toEqual({
      rotate: false,
      reason: "stale-summary",
    });
    expect(through(runs.at(-1)!.ordinal).rotate).toBe(true);
  });

  it("rotates an idle, summarised, big thread using the reported context size", () => {
    expect(decideRotation(facts())).toEqual({
      rotate: true,
      contextBasis: "reported",
      contextTokens: 90_000,
    });
  });

  it("falls back to a transcript estimate when the provider reported nothing", () => {
    expect(
      decideRotation(facts({ reportedContextTokens: null, transcriptChars: 400_000 })),
    ).toEqual({ rotate: true, contextBasis: "estimated", contextTokens: 100_000 });
  });

  it.each([
    ["the setting is off", { enabled: false }, "disabled"],
    ["the sender passed freshContext: false", { freshContext: false }, "explicit-fresh-context"],
    [
      "the sender already asked for a new session",
      { freshContext: true },
      "explicit-fresh-context",
    ],
    ["the message steers a running turn", { steersRunningTurn: true }, "steers-running-turn"],
    ["the message is automatic", { automatic: true }, "automatic"],
    ["it is a side chat", { sideChat: true }, "side-chat"],
    ["a run, request or background task is open", { busy: true }, "busy"],
    ["there is no earlier run", { lastRun: null }, "no-previous-run"],
    [
      "the last run failed",
      { lastRun: { ordinal: 100, status: "failed", completedAtMs: NOW - 90 * MINUTE } },
      "last-run-not-completed",
    ],
    [
      "the last run has no end time",
      { lastRun: { ordinal: 100, status: "completed", completedAtMs: null } },
      "last-run-not-completed",
    ],
    [
      "the thread was active inside the idle window",
      { lastRun: { ordinal: 100, status: "completed", completedAtMs: NOW - 30 * MINUTE } },
      "not-idle",
    ],
    [
      "the idle time is exactly the limit",
      { lastRun: { ordinal: 100, status: "completed", completedAtMs: NOW - 60 * MINUTE } },
      "not-idle",
    ],
    ["there is no summary", { summary: null }, "no-summary"],
    ["the summary is blank", { summary: { text: "  \n", throughRunOrdinal: 100 } }, "no-summary"],
    ["the session is small", { reportedContextTokens: 12_000 }, "small-session"],
    [
      "the estimate says the session is small",
      { reportedContextTokens: null, transcriptChars: 20_000 },
      "small-session",
    ],
  ] as const)("keeps the old session when %s", (_name, overrides, reason) => {
    expect(decideRotation(facts(overrides))).toEqual({ rotate: false, reason });
  });

  it("uses the thresholds it is given", () => {
    expect(decideRotation(facts({ minContextTokens: 100_000 })).rotate).toBe(false);
    expect(
      decideRotation(
        facts({
          idleMinutes: 120,
          lastRun: { ordinal: 100, status: "completed", completedAtMs: NOW - 90 * MINUTE },
        }),
      ).rotate,
    ).toBe(false);
  });
});

describe("rotationSettings", () => {
  it("defaults to on, 60 minutes and 40k tokens", () => {
    expect(rotationSettings({})).toEqual({
      enabled: true,
      idleMinutes: 60,
      minContextTokens: 40_000,
    });
  });

  it("reads the overlay settings and ignores nonsense values", () => {
    expect(
      rotationSettings({
        chainRotationEnabled: false,
        chainRotationIdleMinutes: 15,
        chainRotationMinContextTokens: -3,
      }),
    ).toEqual({ enabled: false, idleMinutes: 15, minContextTokens: 40_000 });
  });
});

describe("buildSeedText", () => {
  const seed = (overrides: Partial<Parameters<typeof buildSeedText>[0]> = {}) =>
    buildSeedText({
      threadId: "thread-1",
      summary: "  The summary.  ",
      lastUserMessage: "Please add the divider.",
      lastAssistantReply: "Added the divider.",
      ...overrides,
    });

  it("holds the summary, the last exchange and where the history lives", () => {
    const text = seed();
    expect(text).toContain("The summary.");
    expect(text).toContain("Please add the divider.");
    expect(text).toContain("Added the divider.");
    expect(text).toContain("t3_thread_read on thread thread-1");
  });

  it("leaves out an exchange side that is missing or blank", () => {
    const text = seed({ lastUserMessage: null, lastAssistantReply: "  " });
    expect(text).not.toContain("Last user message");
    expect(text).not.toContain("Last assistant reply");
  });

  it("cuts long messages to about 2,000 characters, keeping both ends", () => {
    const long = `START${"x".repeat(10_000)}END`;
    const text = seed({ lastUserMessage: long, lastAssistantReply: long });
    expect(text).toContain("START");
    expect(text).toContain("END");
    expect(text).toContain("[…cut…]");
    expect(text.length).toBeLessThan(SEED_SIDE_MAX_CHARS * 2 + 1_500);
  });
});

describe("undo and label", () => {
  it("offers undo only for a rotated run that is still the latest", () => {
    expect(canUndoRotation({ mark: "summary", runOrdinal: 4, latestRunOrdinal: 4 })).toBe(true);
    expect(canUndoRotation({ mark: "summary", runOrdinal: 4, latestRunOrdinal: 5 })).toBe(false);
    expect(canUndoRotation({ mark: "undone", runOrdinal: 4, latestRunOrdinal: 4 })).toBe(false);
    expect(canUndoRotation({ mark: undefined, runOrdinal: 4, latestRunOrdinal: 4 })).toBe(false);
  });

  it("labels only summary rotations", () => {
    expect(freshSessionLabel("summary")).toBe("New session · from summary");
    expect(freshSessionLabel("undone")).toBe("New session · from summary");
    expect(freshSessionLabel(undefined)).toBeNull();
  });
});

describe("withoutUndoneRotationRuns", () => {
  const runs = [{ id: "run1" }, { id: "run2" }, { id: "run3" }];
  const prompt = (runId: string, slubRotation?: "summary" | "undone") => ({
    type: "user_message",
    runId,
    ...(slubRotation === undefined ? {} : { slubRotation }),
  });

  it("drops the run whose prompt was undone, so no handoff covers its exchange", () => {
    // run1 is the old session's last run, run2 the undone fresh session, run3 the re-run.
    const items = [prompt("run1"), prompt("run2", "undone"), prompt("run3")];
    expect(withoutUndoneRotationRuns(runs, items).map((run) => run.id)).toEqual(["run1", "run3"]);
  });

  it("keeps a rotation that was not undone and runs with no marked prompt", () => {
    expect(withoutUndoneRotationRuns(runs, [prompt("run2", "summary")])).toBe(runs);
    expect(withoutUndoneRotationRuns(runs, [])).toBe(runs);
  });

  it("ignores the mark on rows that are not a prompt or have no run", () => {
    const items = [
      { type: "assistant_message", runId: "run2", slubRotation: "undone" as const },
      { type: "user_message", runId: null, slubRotation: "undone" as const },
    ];
    expect(withoutUndoneRotationRuns(runs, items)).toBe(runs);
  });
});
