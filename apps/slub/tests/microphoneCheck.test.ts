import { describe, expect, it } from "vite-plus/test";

import {
  NO_SOUND_MS,
  STILL_NO_SOUND_MS,
  createSilenceCheck,
  hasSignal,
  microphoneCheckStore,
  microphoneName,
} from "../microphoneCheck";

const flat = new Float32Array(8_000);
const quietRoom = Float32Array.from({ length: 8_000 }, (_, i) => Math.sin(i / 3) * 0.0004);

describe("hasSignal", () => {
  it("treats digital silence and a constant offset as no signal", () => {
    expect(hasSignal(flat)).toBe(false);
    expect(hasSignal(new Float32Array(8_000).fill(0.2))).toBe(false);
    expect(hasSignal(Float32Array.from({ length: 8_000 }, (_, i) => (i % 2) * 0.00002))).toBe(
      false,
    );
  });

  it("hears a quiet room, not just speech", () => {
    expect(hasSignal(quietRoom)).toBe(true);
  });
});

describe("createSilenceCheck", () => {
  const clock = () => {
    let time = 0;
    return { now: () => time, advance: (ms: number) => (time += ms) };
  };

  // Flat chunks arrive every half second, as the worklet sends them.
  const flatFor = (
    time: { advance: (ms: number) => void },
    check: ReturnType<typeof createSilenceCheck>,
    ms: number,
  ) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 500) {
      time.advance(Math.min(500, ms - elapsed));
      check.add(flat);
    }
  };

  it("restarts once after a flat start, then asks for a microphone", () => {
    const time = clock();
    const check = createSilenceCheck({ now: time.now });
    check.reset();
    flatFor(time, check, NO_SOUND_MS - 1);
    expect(check.check()).toBe(null);
    flatFor(time, check, 1);
    expect(check.check()).toBe("restart");
    check.settle();
    // The clock waits while the microphone reopens.
    flatFor(time, check, 10_000);
    expect(check.check()).toBe(null);
    check.opened();
    flatFor(time, check, STILL_NO_SOUND_MS);
    expect(check.check()).toBe("ask");
    // Asking stays until a pick or sound.
    flatFor(time, check, 10_000);
    expect(check.check()).toBe(null);
  });

  it("asks again when the picked microphone is flat too, and clears on sound", () => {
    const time = clock();
    const check = createSilenceCheck({ now: time.now });
    check.reset();
    flatFor(time, check, NO_SOUND_MS);
    expect(check.check()).toBe("restart");
    check.settle();
    check.opened();
    flatFor(time, check, STILL_NO_SOUND_MS);
    expect(check.check()).toBe("ask");
    // The user picks another microphone.
    check.settle();
    check.opened();
    flatFor(time, check, STILL_NO_SOUND_MS);
    expect(check.check()).toBe("ask");
    check.settle();
    check.opened();
    time.advance(500);
    expect(check.add(quietRoom)).toBe("heard");
    flatFor(time, check, NO_SOUND_MS - 1);
    expect(check.check()).toBe(null);
  });

  it("leaves a microphone that stopped sending frames to the watchdog", () => {
    const time = clock();
    const check = createSilenceCheck({ now: time.now });
    check.reset();
    check.add(flat);
    time.advance(NO_SOUND_MS * 3);
    expect(check.check()).toBe(null);
  });

  it("never interrupts a live microphone, even a quiet one", () => {
    const time = clock();
    const check = createSilenceCheck({ now: time.now });
    check.reset();
    for (let i = 0; i < 40; i++) {
      time.advance(500);
      expect(check.add(quietRoom)).toBe(null);
      expect(check.check()).toBe(null);
    }
  });

  it("measures a flat stretch from the last chunk with sound", () => {
    const time = clock();
    const check = createSilenceCheck({ now: time.now });
    check.reset();
    flatFor(time, check, 2_000);
    check.add(quietRoom);
    flatFor(time, check, NO_SOUND_MS - 1);
    expect(check.check()).toBe(null);
    flatFor(time, check, 1);
    expect(check.check()).toBe("restart");
  });
});

describe("microphoneCheckStore", () => {
  it("keeps the last recording's device after it ends, and ignores stale recordings", () => {
    const switchTo = () => {};
    microphoneCheckStore.begin("one", switchTo);
    microphoneCheckStore.device("one", { deviceId: "", label: "MacBook Pro Microphone" });
    microphoneCheckStore.update("one", { state: "silent", device: null });
    expect(microphoneCheckStore.get().check?.state).toBe("silent");
    microphoneCheckStore.update("old", null);
    expect(microphoneCheckStore.get().check?.state).toBe("silent");
    microphoneCheckStore.end("one");
    expect(microphoneCheckStore.get()).toEqual({
      check: null,
      device: { deviceId: "", label: "MacBook Pro Microphone" },
      switchTo: null,
    });
  });
});

it("drops Chromium's Default prefix from the system default's name", () => {
  expect(microphoneName("Default - MacBook Pro Microphone (Built-in)")).toBe(
    "MacBook Pro Microphone (Built-in)",
  );
  expect(microphoneName("AirPods Pro")).toBe("AirPods Pro");
});
