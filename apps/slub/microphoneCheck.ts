import { useSyncExternalStore } from "react";

/**
 * Notices an input whose frames hold nothing (muted, virtual, or a Bluetooth track Chromium keeps
 * "live" on zeros): restart it once, then ask for a microphone while recording carries on.
 * Inputs that send no frames at all are microphoneWatchdog.ts's job.
 */

/** Peak-to-peak below this across a whole chunk is a flat line (about 3 steps of 16-bit audio). */
export const FLAT_PEAK_TO_PEAK = 1e-4;
/** Flat this long after recording starts: restart the microphone once. */
export const NO_SOUND_MS = 3_000;
/** Still flat this long after a restart or a switch: ask which microphone to use. */
export const STILL_NO_SOUND_MS = 2_500;
/** No chunk for this long means frames stopped; that is the watchdog's case, not this one. */
const FRAMES_STOPPED_MS = 1_500;

export type MicrophoneDevice = {
  /** Empty for the system default. */
  readonly deviceId: string;
  readonly label: string;
};

export type MicrophoneCheck =
  /** Restarting the microphone or switching to another one. */
  | { readonly state: "fixing"; readonly device: MicrophoneDevice | null }
  /** Nothing is coming in from `device`; a microphone must be picked. */
  | { readonly state: "silent"; readonly device: MicrophoneDevice | null };

/** True when the chunk holds any signal at all. */
export function hasSignal(pcm: Float32Array): boolean {
  let min = Infinity;
  let max = -Infinity;
  for (const sample of pcm) {
    if (sample < min) min = sample;
    if (sample > max) max = sample;
    if (max - min >= FLAT_PEAK_TO_PEAK) return true;
  }
  return false;
}

export type SilenceCheckAction = "restart" | "ask" | "heard" | null;

/**
 * The decision part of the check, fed PCM chunks and polled on a timer. A restart is tried once per
 * silent stretch; after that, or after the user picks a microphone that is also flat, it asks.
 */
export function createSilenceCheck(input: { readonly now?: () => number } = {}) {
  const now = input.now ?? (() => performance.now());
  let flatSince = now();
  let lastChunk = -Infinity;
  let restarted = false;
  let asking = false;
  let settling = false;
  return {
    /** A PCM chunk arrived. Returns "heard" when sound ends a problem that was shown. */
    add(pcm: Float32Array): SilenceCheckAction {
      lastChunk = now();
      if (!hasSignal(pcm)) return null;
      flatSince = now();
      const wasProblem = restarted || asking;
      restarted = false;
      asking = false;
      return wasProblem ? "heard" : null;
    },
    /** Poll regularly while recording. */
    check(): SilenceCheckAction {
      if (settling || asking || now() - lastChunk > FRAMES_STOPPED_MS) return null;
      const flat = now() - flatSince;
      if (!restarted && flat >= NO_SOUND_MS) {
        restarted = true;
        return "restart";
      }
      if (restarted && flat >= STILL_NO_SOUND_MS) {
        asking = true;
        return "ask";
      }
      return null;
    },
    /** A restart or switch is under way; the clock waits for it. */
    settle(): void {
      settling = true;
    },
    /** A new microphone graph is running: measure it from scratch. */
    opened(): void {
      settling = false;
      flatSince = now();
      // A switch the user picked counts as the restart, so the next flat stretch asks again.
      if (asking) {
        asking = false;
        restarted = true;
      }
    },
    /** Recording (re)started from nothing. */
    reset(): void {
      flatSince = now();
      restarted = false;
      asking = false;
      settling = false;
    },
  };
}

/** Readable name for a capture track. Chromium prefixes the system default's label with "Default - ". */
export function microphoneName(label: string): string {
  return label.replace(/^Default\s*-\s*/u, "").trim();
}

type Live = {
  readonly recordingId: string;
  readonly switchTo: (deviceId: string) => void;
  check: MicrophoneCheck | null;
  device: MicrophoneDevice | null;
};

export type MicrophoneCheckSnapshot = {
  /** The recording's open problem, or null while sound is coming in. */
  readonly check: MicrophoneCheck | null;
  /** The device the current (or, after it ends, the last) recording used. */
  readonly device: MicrophoneDevice | null;
  /** Moves the live recording to another microphone; null when nothing is recording. */
  readonly switchTo: ((deviceId: string) => void) | null;
};

const EMPTY: MicrophoneCheckSnapshot = { check: null, device: null, switchTo: null };
let live: Live | null = null;
let snapshot: MicrophoneCheckSnapshot = EMPTY;
const listeners = new Set<() => void>();

function publish(next: MicrophoneCheckSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function publishLive() {
  if (!live) return;
  publish({ check: live.check, device: live.device, switchTo: live.switchTo });
}

/** One recording owns the microphone at a time; the latest to start wins. */
export const microphoneCheckStore = {
  begin(recordingId: string, switchTo: (deviceId: string) => void): void {
    live = { recordingId, switchTo, check: null, device: null };
    publishLive();
  },
  device(recordingId: string, device: MicrophoneDevice): void {
    if (live?.recordingId !== recordingId) return;
    live.device = device;
    publishLive();
  },
  update(recordingId: string, check: MicrophoneCheck | null): void {
    if (live?.recordingId !== recordingId) return;
    live.check = check;
    publishLive();
  },
  /** The recording stopped; its device stays known for the error it may end in. */
  end(recordingId: string): void {
    if (live?.recordingId !== recordingId) return;
    const device = live.device;
    live = null;
    publish({ check: null, device, switchTo: null });
  },
  get(): MicrophoneCheckSnapshot {
    return snapshot;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useMicrophoneCheck(): MicrophoneCheckSnapshot {
  return useSyncExternalStore(
    microphoneCheckStore.subscribe,
    microphoneCheckStore.get,
    () => EMPTY,
  );
}
