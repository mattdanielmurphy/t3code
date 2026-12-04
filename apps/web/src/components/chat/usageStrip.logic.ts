import type { ServerProviderUsageWindow, UsageLimitsReport } from "@t3tools/contracts";
import { paceRemainingPercent, remainingPercent } from "@t3tools/shared/usageLimits";

/** Session joins the compact strip once its quota left is within this many points of the pace mark. */
export const SESSION_NEAR_PACE_POINTS = 10;
/** Without a pace mark (no reset time), session joins once this little is left. */
const SESSION_LOW_REMAINING_PERCENT = 20;

export interface CompactUsage {
  readonly primary: ServerProviderUsageWindow | null;
  readonly session: ServerProviderUsageWindow | null;
}

const tightest = (windows: readonly ServerProviderUsageWindow[]) =>
  windows.reduce<ServerProviderUsageWindow | null>(
    (best, window) =>
      best === null || remainingPercent(window) < remainingPercent(best) ? window : best,
    null,
  );

export function sessionNearPace(window: ServerProviderUsageWindow, now: number): boolean {
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(window, now);
  return timeLeft === null
    ? remaining <= SESSION_LOW_REMAINING_PERCENT
    : remaining - timeLeft < SESSION_NEAR_PACE_POINTS;
}

/**
 * The strip's resting state: the tightest weekly window (any longer window when there is no
 * weekly one), plus the tightest session window only while it is near or over pace.
 */
export function compactUsage(report: UsageLimitsReport, now: number): CompactUsage {
  const windows = report.accounts.flatMap((account) =>
    account.limits.unavailable ? [] : account.limits.windows,
  );
  const sessions = windows.filter((window) => window.kind === "session");
  const longer = windows.filter((window) => window.kind !== "session");
  const weekly = longer.filter((window) => window.kind === "weekly");
  const primary = tightest(weekly.length > 0 ? weekly : longer);
  const session = tightest(sessions);
  if (primary === null) return { primary: session, session: null };
  return { primary, session: session !== null && sessionNearPace(session, now) ? session : null };
}
