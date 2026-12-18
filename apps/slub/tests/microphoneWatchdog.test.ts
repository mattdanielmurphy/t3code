import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import {
  createMicrophoneWatchdog,
  MICROPHONE_REOPEN_TIMEOUT_MS,
  MICROPHONE_STALL_MS,
} from "../microphoneWatchdog";

// Fake timers throughout; advancing them also runs the watchdog's pending promise callbacks.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const settle = () => vi.advanceTimersByTimeAsync(0);

const setup = (reopen: () => Promise<void> = async () => {}) => {
  let time = 0;
  const fail = vi.fn();
  const reopenSpy = vi.fn(reopen);
  const watchdog = createMicrophoneWatchdog({ reopen: reopenSpy, fail, now: () => time });
  return {
    watchdog,
    fail,
    reopen: reopenSpy,
    advance: (ms: number) => {
      time += ms;
      watchdog.check();
    },
  };
};

it("leaves a microphone that keeps sending audio alone, even when the room is quiet", () => {
  const { watchdog, reopen, advance } = setup();
  for (let index = 0; index < 20; index++) {
    advance(500);
    watchdog.heard();
  }
  expect(reopen).not.toHaveBeenCalled();
});

it("reopens a microphone that went silent as it opened (Bluetooth profile switch)", async () => {
  const { watchdog, reopen, fail, advance } = setup();
  advance(MICROPHONE_STALL_MS - 1);
  expect(reopen).not.toHaveBeenCalled();
  advance(1);
  expect(reopen).toHaveBeenCalledOnce();
  await settle();
  watchdog.heard();
  advance(MICROPHONE_STALL_MS - 1);
  expect(reopen).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
});

it("reopens on an ended track, and reports the microphone once reopening stops helping", async () => {
  const { watchdog, reopen, fail, advance } = setup();
  watchdog.lost();
  watchdog.lost();
  expect(reopen).toHaveBeenCalledOnce();
  await settle();
  advance(MICROPHONE_STALL_MS);
  expect(reopen).toHaveBeenCalledTimes(2);
  await settle();
  advance(MICROPHONE_STALL_MS);
  expect(reopen).toHaveBeenCalledTimes(2);
  expect(fail).toHaveBeenCalledOnce();
  advance(MICROPHONE_STALL_MS);
  expect(fail).toHaveBeenCalledOnce();
});

it("reports the microphone when it cannot be reopened, and never after stop", async () => {
  const failing = setup(async () => {
    throw new Error("NotReadableError");
  });
  failing.watchdog.lost();
  await settle();
  expect(failing.fail).toHaveBeenCalledOnce();

  const stopped = setup();
  stopped.watchdog.stop();
  stopped.advance(MICROPHONE_STALL_MS * 3);
  stopped.watchdog.lost();
  expect(stopped.reopen).not.toHaveBeenCalled();
  expect(stopped.fail).not.toHaveBeenCalled();
});

it("treats a reopen that never finishes as failed", async () => {
  const { watchdog, fail } = setup(() => new Promise<void>(() => {}));
  watchdog.lost();
  await vi.advanceTimersByTimeAsync(MICROPHONE_REOPEN_TIMEOUT_MS - 1);
  expect(fail).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(fail).toHaveBeenCalledOnce();
});
