// @effect-diagnostics nodeBuiltinImport:off -- The macOS alert is a detached best-effort notification outside the dispatch effect.
import * as NodeChildProcess from "node:child_process";

/**
 * Quota guard: too many turns not started by a person in a short window look like a loop, so further
 * ones are queued and held until a person resumes the thread. Counts are in memory; restart loops
 * have their own cap in RestartContinuation.ts.
 */
const RUNAWAY_WINDOW_MS = 15 * 60 * 1_000;
/** More than this many automatic turns in one thread inside the window pauses that thread. */
const RUNAWAY_THREAD_LIMIT = 6;
/** More than this many automatic turns across all threads inside the window pauses every thread. */
const RUNAWAY_GLOBAL_LIMIT = 30;

export type RunawayVerdict =
  | { readonly hold: false }
  | { readonly hold: true; readonly scope: "thread" | "global"; readonly firstTrip: boolean };

export interface RunawayGuardOptions {
  /** Off when SLUB_RUNAWAY_GUARD=0: the server test suite shares one orchestrator across many tests. */
  readonly enabled?: boolean;
  readonly windowMs?: number;
  readonly threadLimit?: number;
  readonly globalLimit?: number;
  readonly onTrip?: (scope: "thread" | "global", threadId: string) => void;
}

export function makeRunawayGuard(options: RunawayGuardOptions = {}) {
  const enabled = options.enabled ?? process.env.SLUB_RUNAWAY_GUARD !== "0";
  const windowMs = options.windowMs ?? RUNAWAY_WINDOW_MS;
  const threadLimit = options.threadLimit ?? RUNAWAY_THREAD_LIMIT;
  const globalLimit = options.globalLimit ?? RUNAWAY_GLOBAL_LIMIT;
  const perThread = new Map<string, Array<number>>();
  let global: Array<number> = [];
  const trippedThreads = new Set<string>();
  let globalTripped = false;

  const prune = (times: Array<number>, now: number) => times.filter((t) => now - t < windowMs);

  return {
    /** A person wrote in this thread: its count starts over. */
    noteUserMessage(threadId: string) {
      perThread.delete(threadId);
      trippedThreads.delete(threadId);
    },
    /**
     * Decide whether an automatic turn may start now. Allowed turns are counted; held ones are not,
     * so the window drains while a person decides.
     */
    checkAutomatic(threadId: string, now: number): RunawayVerdict {
      if (!enabled) return { hold: false };
      global = prune(global, now);
      const threadTimes = prune(perThread.get(threadId) ?? [], now);
      if (globalTripped && global.length < globalLimit) globalTripped = false;
      if (threadTimes.length >= threadLimit) {
        perThread.set(threadId, threadTimes);
        const firstTrip = !trippedThreads.has(threadId);
        trippedThreads.add(threadId);
        if (firstTrip) options.onTrip?.("thread", threadId);
        return { hold: true, scope: "thread", firstTrip };
      }
      if (global.length >= globalLimit) {
        perThread.set(threadId, threadTimes);
        const firstTrip = !globalTripped;
        globalTripped = true;
        if (firstTrip) options.onTrip?.("global", threadId);
        return { hold: true, scope: "global", firstTrip };
      }
      threadTimes.push(now);
      perThread.set(threadId, threadTimes);
      global.push(now);
      return { hold: false };
    },
  };
}

export type RunawayGuard = ReturnType<typeof makeRunawayGuard>;

/** A macOS notification, so a paused thread is not missed. Best effort; never throws. */
export function notifyRunawayTrip(scope: "thread" | "global") {
  const message =
    scope === "global"
      ? "Paused all automatic turns: more than 30 ran in 15 minutes. Open a thread and press Resume to continue it."
      : "Paused a thread: more than 6 automatic turns ran in 15 minutes. Press Resume in that thread to continue.";
  try {
    const child = NodeChildProcess.spawn(
      "osascript",
      ["-e", `display notification "${message}" with title "Slub Code: possible loop"`],
      { stdio: "ignore", detached: true },
    );
    child.on("error", () => {});
    child.unref();
  } catch {
    // A missing notification must never break dispatch.
  }
}
