/**
 * Reopens a microphone that stops sending audio mid-recording. AirPods switching to headset mode
 * stall the capture context or end its track within milliseconds; reopening works once they have
 * switched, and when it doesn't, `fail` says so instead of recording nothing.
 */
export type MicrophoneWatchdog = {
  /** Audio (a meter reading or a PCM chunk) arrived. */
  readonly heard: () => void;
  /** The capture track ended. */
  readonly lost: () => void;
  /** Call regularly while recording; treats a long silence from the device as a loss. */
  readonly check: () => void;
  readonly stop: () => void;
};

/** No audio at all, not even a quiet meter reading, for this long means the device stopped. */
export const MICROPHONE_STALL_MS = 2_000;
const MAX_REOPENS = 2;
/** A reopen that has not finished by then (a permission prompt, an audio context that never starts) failed. */
export const MICROPHONE_REOPEN_TIMEOUT_MS = 5_000;

export function createMicrophoneWatchdog(input: {
  readonly reopen: () => Promise<void>;
  readonly fail: () => void;
  readonly now?: () => number;
  readonly stallMs?: number;
}): MicrophoneWatchdog {
  const now = input.now ?? (() => performance.now());
  const stallMs = input.stallMs ?? MICROPHONE_STALL_MS;
  let last = now();
  let reopens = 0;
  let reopening = false;
  let over = false;
  const giveUp = () => {
    if (over) return;
    over = true;
    input.fail();
  };
  const lost = () => {
    if (over || reopening) return;
    if (reopens >= MAX_REOPENS) return giveUp();
    reopens++;
    reopening = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    Promise.race([
      input.reopen(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), MICROPHONE_REOPEN_TIMEOUT_MS);
      }),
    ])
      .finally(() => clearTimeout(timer))
      .then(
        () => {
          reopening = false;
          last = now();
        },
        () => {
          reopening = false;
          giveUp();
        },
      );
  };
  return {
    heard: () => {
      last = now();
    },
    lost,
    check: () => {
      if (!over && !reopening && now() - last >= stallMs) lost();
    },
    stop: () => {
      over = true;
    },
  };
}
