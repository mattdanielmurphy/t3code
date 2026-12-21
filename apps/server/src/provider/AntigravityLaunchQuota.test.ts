import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import { exhaustedGeminiWindows, readAntigravityGeminiQuota } from "./AntigravityLaunchQuota.ts";

const now = Date.parse("2026-12-21T05:00:00Z");
const weekly = {
  id: "gemini-weekly",
  window: "weekly",
  remaining_fraction: 0.22,
  reset_time: "2026-12-27T04:01:35Z",
};
const fiveHour = {
  id: "gemini-5h",
  window: "5h",
  remaining_fraction: 0.003553733229637146,
  reset_time: "2026-12-21T07:34:11Z",
};
const usage = (...buckets: unknown[]) =>
  JSON.stringify({
    status: "SUCCESS",
    command: { name: "usage", data: { groups: [{ buckets }] } },
  });

it("checks the five-hour Gemini limit even with weekly quota and a fractional balance", () => {
  expect(exhaustedGeminiWindows(usage(weekly, fiveHour), now)).toEqual([
    { label: "five-hour", resetsAt: "2026-12-21T07:34:11.000Z" },
  ]);
});

it("checks the weekly Gemini limit independently and reports both exhausted windows", () => {
  const spentWeek = { ...weekly, remaining_fraction: 0 };
  expect(
    exhaustedGeminiWindows(usage(spentWeek, { ...fiveHour, remaining_fraction: 0.2 }), now),
  ).toEqual([{ label: "weekly", resetsAt: "2026-12-27T04:01:35.000Z" }]);
  expect(
    exhaustedGeminiWindows(usage(spentWeek, fiveHour), now)?.map(({ label }) => label),
  ).toEqual(["weekly", "five-hour"]);
});

it("requires fresh positive balances in both windows before launching", () => {
  const available = { ...fiveHour, remaining_fraction: 0.25 };
  expect(exhaustedGeminiWindows(usage(weekly, available), now)).toEqual([]);
  expect(exhaustedGeminiWindows(usage(weekly), now)).toBeNull();
  expect(exhaustedGeminiWindows(usage(weekly, available, available), now)).toBeNull();
  expect(
    exhaustedGeminiWindows(usage(weekly, available), Date.parse(fiveHour.reset_time)),
  ).toBeNull();
});

it("drops a reset that has passed and still checks the other window", () => {
  const reset = Date.parse(fiveHour.reset_time);
  expect(exhaustedGeminiWindows(usage(weekly, fiveHour), reset)).toBeNull();
  expect(
    exhaustedGeminiWindows(usage({ ...weekly, remaining_fraction: 0 }, fiveHour), reset),
  ).toEqual([{ label: "weekly", resetsAt: "2026-12-27T04:01:35.000Z" }]);
});

it("handles missing reset times, unrelated families, ambiguous buckets and malformed reports", () => {
  expect(exhaustedGeminiWindows(usage({ ...fiveHour, reset_time: undefined }), now)).toEqual([
    { label: "five-hour", resetsAt: null },
  ]);
  expect(exhaustedGeminiWindows(usage(weekly, { ...fiveHour, id: "claude-5h" }), now)).toBeNull();
  expect(
    exhaustedGeminiWindows(usage(fiveHour, { ...fiveHour, remaining_fraction: 1 }), now),
  ).toBeNull();
  expect(exhaustedGeminiWindows(usage({ ...fiveHour, remaining_fraction: "0" }), now)).toBeNull();
  expect(exhaustedGeminiWindows("502 upstream unavailable", now)).toBeNull();
});

const input = {
  command: "/instance/bin/configured-agy",
  cwd: "/instance/profile",
  environment: { HOME: "/instance/home", GEMINI_HOME: "/instance/profile" },
};

it.effect("reads only the configured CLI and rejects unsuccessful or oversized output", () =>
  Effect.gen(function* () {
    const read = (stdout: string, code: number) =>
      readAntigravityGeminiQuota(Effect.succeed(input)).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) =>
            Effect.sync(() => {
              expect(command._tag).toBe("StandardCommand");
              if (command._tag !== "StandardCommand") throw new Error("Expected one quota command");
              expect(command.command).toBe(input.command);
              expect(command.args).toEqual(["usage", "--json"]);
              expect(command.options).toMatchObject({
                cwd: input.cwd,
                env: input.environment,
                extendEnv: false,
                stdin: "ignore",
                stderr: "ignore",
              });
              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(1),
                exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
                isRunning: Effect.succeed(false),
                kill: () => Effect.void,
                unref: Effect.succeed(Effect.void),
                stdin: Sink.drain,
                stdout: Stream.encodeText(Stream.make(stdout)),
                stderr: Stream.empty,
                all: Stream.empty,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
              });
            }),
          ),
        ),
      );
    const json = usage({ ...fiveHour, reset_time: undefined });
    expect(yield* read(json, 0)).toEqual([{ label: "five-hour", resetsAt: null }]);
    expect(yield* read(json, 1)).toBeNull();
    expect(yield* read(json + " ".repeat(64 * 1024), 0)).toBeNull();
  }),
);

it.effect("returns on time even while provider executable resolution holds a lock", () =>
  Effect.gen(function* () {
    const resolveCommand = Effect.sleep("12 seconds").pipe(
      Effect.as(input),
      Effect.uninterruptible,
    );
    const probe = yield* readAntigravityGeminiQuota(resolveCommand).pipe(
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("Unexpected subprocess")),
      ),
      Effect.forkScoped,
    );
    yield* TestClock.adjust("6 seconds");
    expect(yield* Fiber.join(probe)).toBeNull();
    yield* TestClock.adjust("6 seconds");
  }),
);
