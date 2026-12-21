import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const GeminiBucket = Schema.Struct({
  id: Schema.String,
  window: Schema.String,
  remaining_fraction: Schema.Number,
  reset_time: Schema.optional(Schema.NullOr(Schema.String)),
});
const UsageResponse = Schema.fromJsonString(
  Schema.Struct({
    status: Schema.Literal("SUCCESS"),
    command: Schema.Struct({
      name: Schema.Literal("usage"),
      data: Schema.Struct({
        groups: Schema.Array(Schema.Struct({ buckets: Schema.Array(Schema.Unknown) })),
      }),
    }),
  }),
);
const decodeUsage = Schema.decodeUnknownOption(UsageResponse);
const decodeBucket = Schema.decodeUnknownOption(GeminiBucket);

const geminiWindows = [
  { id: "gemini-weekly", window: "weekly", label: "weekly" },
  { id: "gemini-5h", window: "5h", label: "five-hour" },
] as const;

export interface ExhaustedGeminiWindow {
  readonly label: (typeof geminiWindows)[number]["label"];
  readonly resetsAt: string | null;
}

export interface AntigravityLaunchQuotaProbe {
  readonly readGeminiLaunchQuota: Effect.Effect<ReadonlyArray<ExhaustedGeminiWindow> | null>;
}

export function exhaustedGeminiWindows(
  json: string,
  now: number,
): ReadonlyArray<ExhaustedGeminiWindow> | null {
  const usage = decodeUsage(json);
  if (Option.isNone(usage)) return null;
  const buckets = usage.value.command.data.groups
    .flatMap((group) => group.buckets)
    .flatMap((bucket) => Option.toArray(decodeBucket(bucket)));
  // Only an empty array proves that both windows have capacity.
  let verified = 0;
  const exhausted = geminiWindows.flatMap(({ id, window, label }) => {
    const matches = buckets.filter((bucket) => bucket.id === id && bucket.window === window);
    const bucket = matches[0];
    // The CLI reports whole percentages. A small nonzero fraction can display as 0%
    // and the API can already reject a turn that needs more than that balance.
    if (
      matches.length !== 1 ||
      !bucket ||
      bucket.remaining_fraction < 0 ||
      bucket.remaining_fraction > 1
    )
      return [];
    const time = bucket.reset_time;
    const reset =
      time && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(time) ? Date.parse(time) : NaN;
    if (Number.isFinite(reset) && reset <= now) return [];
    verified++;
    if (Math.round(bucket.remaining_fraction * 100) !== 0) return [];
    const resetsAt = Number.isFinite(reset) ? DateTime.formatIso(DateTime.makeUnsafe(reset)) : null;
    return [{ label, resetsAt }];
  });
  return exhausted.length || verified === geminiWindows.length ? exhausted : null;
}

interface AntigravityQuotaCommand {
  readonly command: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string;
}

export const readAntigravityGeminiQuota = Effect.fn("AntigravityLaunchQuota.read")(
  function* <E, R>(resolveCommand: Effect.Effect<AntigravityQuotaCommand | undefined, E, R>) {
    // Installation resolution can be releasing its managed lock after the
    // caller's deadline. Finish that cleanup without delaying the caller.
    const input = yield* Effect.acquireUseRelease(
      Effect.forkDetach(resolveCommand, { uninterruptible: false }),
      Fiber.join,
      (fiber) => Fiber.interrupt(fiber).pipe(Effect.forkDetach, Effect.asVoid),
    );
    if (!input) return null;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      ChildProcess.make(input.command, ["usage", "--json"], {
        cwd: input.cwd,
        env: input.environment,
        extendEnv: false,
        stdin: "ignore",
        stderr: "ignore",
        shell: false,
        forceKillAfter: "250 millis",
      }),
    );
    const [stdout, code] = yield* Effect.all(
      [collectUint8StreamText({ stream: child.stdout, maxBytes: 64 * 1024 }), child.exitCode],
      { concurrency: "unbounded" },
    );
    if (Number(code) !== 0 || stdout.truncated || stdout.invalidUtf8) return null;
    return exhaustedGeminiWindows(stdout.text, yield* Clock.currentTimeMillis);
  },
  Effect.scoped,
  Effect.timeout("6 seconds"),
  Effect.orElseSucceed(() => null),
);
