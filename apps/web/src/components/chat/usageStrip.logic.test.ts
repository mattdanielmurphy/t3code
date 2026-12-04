import type { ServerProviderUsageWindow, UsageLimitsReport } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { compactUsage, SESSION_NEAR_PACE_POINTS, sessionNearPace } from "./usageStrip.logic";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

/** A window whose pace mark sits at `timeLeft`% of the window remaining. */
function windowAt(
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  remaining: number,
  timeLeft: number | null,
  label = id,
): ServerProviderUsageWindow {
  const durationMins = kind === "session" ? 300 : 7 * 24 * 60;
  return {
    id,
    kind,
    label,
    usedPercent: 100 - remaining,
    ...(timeLeft === null
      ? {}
      : {
          windowDurationMins: durationMins,
          resetsAt: new Date(NOW + (durationMins * 60_000 * timeLeft) / 100).toISOString(),
        }),
  };
}

function report(windows: ServerProviderUsageWindow[], unavailable = false): UsageLimitsReport {
  return {
    createdAt: new Date(NOW).toISOString(),
    notices: [],
    accounts: [
      {
        id: "claude",
        driver: "claudeAgent" as never,
        label: "Claude",
        limits: {
          checkedAt: new Date(NOW - HOUR).toISOString(),
          windows,
          ...(unavailable ? { unavailable: { reason: "probeFailed" as const } } : {}),
        } as never,
      },
    ],
  };
}

describe("sessionNearPace", () => {
  it("hides session with plenty of headroom over the pace mark", () => {
    expect(sessionNearPace(windowAt("s", "session", 96, 80), NOW)).toBe(false);
  });

  it("shows session within the near-pace margin", () => {
    const remaining = 80 + SESSION_NEAR_PACE_POINTS - 1;
    expect(sessionNearPace(windowAt("s", "session", remaining, 80), NOW)).toBe(true);
  });

  it("shows session over pace", () => {
    expect(sessionNearPace(windowAt("s", "session", 40, 80), NOW)).toBe(true);
  });

  it("falls back to a low-remaining threshold without a pace mark", () => {
    expect(sessionNearPace(windowAt("s", "session", 60, null), NOW)).toBe(false);
    expect(sessionNearPace(windowAt("s", "session", 15, null), NOW)).toBe(true);
  });
});

describe("compactUsage", () => {
  it("shows only the tightest weekly window while session is comfortable", () => {
    const result = compactUsage(
      report([
        windowAt("session", "session", 96, 80),
        windowAt("weekly", "weekly", 36, 53),
        windowAt("weekly-fable", "weekly", 83, 53),
      ]),
      NOW,
    );
    expect(result.primary?.id).toBe("weekly");
    expect(result.session).toBeNull();
  });

  it("adds session once it nears pace", () => {
    const result = compactUsage(
      report([windowAt("session", "session", 30, 40), windowAt("weekly", "weekly", 70, 53)]),
      NOW,
    );
    expect(result.primary?.id).toBe("weekly");
    expect(result.session?.id).toBe("session");
  });

  it("uses a longer window when there is no weekly one", () => {
    const result = compactUsage(report([windowAt("month", "monthly", 50, 50)]), NOW);
    expect(result.primary?.id).toBe("month");
  });

  it("shows session alone when it is the only window", () => {
    const result = compactUsage(report([windowAt("session", "session", 90, 10)]), NOW);
    expect(result.primary?.id).toBe("session");
    expect(result.session).toBeNull();
  });

  it("ignores accounts whose limits could not be read", () => {
    const result = compactUsage(report([windowAt("weekly", "weekly", 40, 50)], true), NOW);
    expect(result.primary).toBeNull();
  });
});
