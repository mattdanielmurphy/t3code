import { afterEach, expect, it, vi } from "vite-plus/test";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import {
  startReadAloud,
  stopReadAloud,
  continueReadAloud,
  useReadAloud,
  autoReadPaused,
  rememberReadAloudSend,
  consumeReadAloudSend,
  startAutoReadAloud,
  noteReadAloudCompletion,
  suppressReadAloud,
  isReadAloudSuppressed,
} from "./readAloud";
import { persistClientSettingsPatch } from "./hooks/useSettings";
import { runEnvironmentSpeech } from "./speech/runEnvironmentSpeech";
vi.mock("./speech/runEnvironmentSpeech", () => ({ runEnvironmentSpeech: vi.fn() }));
const clientSettings = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("./hooks/useSettings", () => ({
  getClientSettings: () => clientSettings.current ?? DEFAULT_CLIENT_SETTINGS,
  persistClientSettingsPatch: vi.fn(),
}));
vi.mock("./i18n/messages", () => ({ m: (message: string) => message }));
const prepared = {} as PreparedConnection;
const activeSuppressions: Array<() => void> = [];
function acquireSuppression() {
  const release = suppressReadAloud();
  activeSuppressions.push(release);
  return release;
}

afterEach(() => {
  while (activeSuppressions.length) activeSuppressions.pop()!();
  clientSettings.current = null;
  stopReadAloud();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(runEnvironmentSpeech).mockReset();
  vi.mocked(persistClientSettingsPatch).mockReset();
});

it("plays one automatic paragraph, prefetches, waits for Continue, and revokes audio URLs", async () => {
  const first = Promise.withResolvers<Uint8Array>();
  const second = Promise.withResolvers<Uint8Array>();
  const played = Promise.withResolvers<void>();
  const continued = Promise.withResolvers<void>();
  const audio = {
    src: "",
    onended: () => {},
    onerror: () => {},
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    play: vi
      .fn()
      .mockImplementationOnce(() => {
        played.resolve();
        return Promise.resolve();
      })
      .mockImplementationOnce(() => {
        continued.resolve();
        return Promise.resolve();
      }),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio;
    }),
  );
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL")
    .mockReturnValueOnce("blob:first")
    .mockReturnValueOnce("blob:second");
  vi.mocked(runEnvironmentSpeech)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  startReadAloud(prepared, "reply", "First paragraph.\n\nSecond paragraph.", true);
  expect(useReadAloud.getState().phase).toBe("loading");
  first.resolve(new Uint8Array([1]));
  await played.promise;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(runEnvironmentSpeech).toHaveBeenCalledTimes(2);
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("paused-after-first-paragraph");
  second.resolve(new Uint8Array([2]));
  continueReadAloud();
  await continued.promise;
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("idle");
  expect(revoke.mock.calls).toEqual([["blob:first"], ["blob:second"]]);
});
it("cancels obsolete synthesis when a new reply replaces it", async () => {
  const old = Promise.withResolvers<Uint8Array>();
  const fresh = Promise.withResolvers<Uint8Array>();
  const played = Promise.withResolvers<void>();
  const play = vi.fn(() => {
    played.resolve();
    return Promise.resolve();
  });
  vi.stubGlobal(
    "Audio",
    class {
      pause() {}
      load() {}
      removeAttribute() {}
      play = play;
    },
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fresh");
  vi.mocked(runEnvironmentSpeech)
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(fresh.promise);
  startReadAloud(prepared, "old", "Old reply");
  const signal = vi.mocked(runEnvironmentSpeech).mock.calls[0]![1]!.signal;
  startReadAloud(prepared, "new", "New reply");
  expect(signal?.aborted).toBe(true);
  old.resolve(new Uint8Array([1]));
  fresh.resolve(new Uint8Array([2]));
  await played.promise;
  expect(url).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledTimes(1);
  expect(useReadAloud.getState().messageId).toBe("new");
});
it("attributes submissions to a single client/thread and expires timed snoozes", () => {
  expect(autoReadPaused(null, 100)).toBe(false);
  expect(autoReadPaused(0, 100)).toBe(true);
  expect(autoReadPaused(101, 100)).toBe(true);
  expect(autoReadPaused(100, 100)).toBe(false);
  rememberReadAloudSend("env", "thread", "user");
  expect(consumeReadAloudSend("env", "other", "user")).toBe(false);
  rememberReadAloudSend("env", "thread", "user");
  expect(consumeReadAloudSend("env", "thread", "user")).toBe(true);
  expect(consumeReadAloudSend("env", "thread", "user")).toBe(false);
});

it("finishes every chunk of the first paragraph before asking to continue", async () => {
  const firstPlayed = Promise.withResolvers<void>();
  const secondPlayed = Promise.withResolvers<void>();
  const audio = {
    src: "",
    onended: () => {},
    onerror: () => {},
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    play: vi
      .fn()
      .mockImplementationOnce(() => {
        firstPlayed.resolve();
        return Promise.resolve();
      })
      .mockImplementationOnce(() => {
        secondPlayed.resolve();
        return Promise.resolve();
      }),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio;
    }),
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:paragraph");
  vi.mocked(runEnvironmentSpeech).mockResolvedValue(new Uint8Array([1]));
  startReadAloud(prepared, "long", "word ".repeat(1000) + "\n\nSecond paragraph.", true);
  await firstPlayed.promise;
  await Promise.resolve();
  audio.onended();
  await secondPlayed.promise;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("paused-after-first-paragraph");
  expect(audio.play).toHaveBeenCalledTimes(2);
});

function fakeAudio() {
  const plays: Array<PromiseWithResolvers<void>> = [];
  const audio = {
    src: "",
    onended: () => {},
    onerror: () => {},
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    play: vi.fn(() => {
      plays.at(-1)?.resolve();
      return Promise.resolve();
    }),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio;
    }),
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:chunk");
  vi.mocked(runEnvironmentSpeech).mockResolvedValue(new Uint8Array([1]));
  const nextPlay = async () => {
    const played = Promise.withResolvers<void>();
    plays.push(played);
    return played.promise.then(() => Promise.resolve());
  };
  return { audio, nextPlay };
}

it("auto-read reads every paragraph when Stop after the first paragraph is off (the default)", async () => {
  expect(DEFAULT_CLIENT_SETTINGS.readAloudFirstParagraphOnly).toBe(false);
  const { audio, nextPlay } = fakeAudio();
  let played = nextPlay();
  startAutoReadAloud(prepared, "reply", "One.\n\nTwo.\n\nThree.");
  for (let index = 0; index < 3; index++) {
    await played;
    await Promise.resolve();
    expect(useReadAloud.getState().phase).toBe("playing");
    played = nextPlay();
    audio.onended();
  }
  expect(useReadAloud.getState().phase).toBe("idle");
  expect(audio.play).toHaveBeenCalledTimes(3);
});

it("auto-read pauses after the first paragraph when the setting is on", async () => {
  clientSettings.current = { ...DEFAULT_CLIENT_SETTINGS, readAloudFirstParagraphOnly: true };
  const { audio, nextPlay } = fakeAudio();
  const played = nextPlay();
  startAutoReadAloud(prepared, "reply", "One.\n\nTwo.");
  await played;
  await Promise.resolve();
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("paused-after-first-paragraph");
  expect(audio.play).toHaveBeenCalledTimes(1);
});

it("suppressReadAloud immediately stops preexisting playback, aborts prefetch, and ignores late events", async () => {
  const first = Promise.withResolvers<Uint8Array>();
  const prefetch = Promise.withResolvers<Uint8Array>();
  const played = Promise.withResolvers<void>();
  const audio = {
    src: "",
    onended: () => {},
    onerror: () => {},
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    play: vi.fn(() => {
      played.resolve();
      return Promise.resolve();
    }),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio;
    }),
  );
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:active");
  vi.mocked(runEnvironmentSpeech)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(prefetch.promise);

  startReadAloud(prepared, "reply-1", "First paragraph.\n\nSecond paragraph.");
  first.resolve(new Uint8Array([1]));
  await played.promise;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(runEnvironmentSpeech).toHaveBeenCalledTimes(2);
  const prefetchSignal = vi.mocked(runEnvironmentSpeech).mock.calls[1]![1]!.signal;

  const release = acquireSuppression();
  expect(isReadAloudSuppressed()).toBe(true);
  expect(prefetchSignal?.aborted).toBe(true);
  expect(audio.pause).toHaveBeenCalledTimes(1);
  expect(audio.removeAttribute).toHaveBeenCalledWith("src");
  expect(audio.load).toHaveBeenCalledTimes(1);
  expect(revoke.mock.calls).toEqual([["blob:active"]]);
  expect(useReadAloud.getState()).toEqual({
    phase: "idle",
    messageId: null,
    error: null,
    completion: null,
  });

  // Late prefetch resolution and late audio callbacks must not resume or error or double-revoke.
  prefetch.resolve(new Uint8Array([2]));
  audio.onended();
  audio.onerror();
  await Promise.resolve();
  expect(createUrl).toHaveBeenCalledTimes(1);
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(useReadAloud.getState().phase).toBe("idle");

  release();
  expect(isReadAloudSuppressed()).toBe(false);
  expect(useReadAloud.getState().phase).toBe("idle");
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(persistClientSettingsPatch).not.toHaveBeenCalled();
});

it("suppressReadAloud aborts in-flight loading synthesis so late settlement never plays after hangup", async () => {
  const inflight = Promise.withResolvers<Uint8Array>();
  const play = vi.fn(() => Promise.resolve());
  vi.stubGlobal(
    "Audio",
    class {
      pause() {}
      load() {}
      removeAttribute() {}
      play = play;
    },
  );
  const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:late");
  vi.mocked(runEnvironmentSpeech).mockReturnValueOnce(inflight.promise);

  startAutoReadAloud(prepared, "loading-reply", "Hello there.");
  expect(useReadAloud.getState().phase).toBe("loading");
  const signal = vi.mocked(runEnvironmentSpeech).mock.calls[0]![1]!.signal;

  const release = acquireSuppression();
  expect(signal?.aborted).toBe(true);
  expect(useReadAloud.getState().phase).toBe("idle");

  // Even after hanging up, the stale in-flight synthesis settling late must not play.
  release();
  inflight.resolve(new Uint8Array([9]));
  await Promise.resolve();
  await Promise.resolve();
  expect(createUrl).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();
  expect(useReadAloud.getState().phase).toBe("idle");
});

it("suppressReadAloud clears paused-after-first-paragraph and pending auto-read without resuming at hangup", async () => {
  clientSettings.current = { ...DEFAULT_CLIENT_SETTINGS, readAloudFirstParagraphOnly: true };
  const { audio, nextPlay } = fakeAudio();
  const played = nextPlay();

  startAutoReadAloud(prepared, "paused-reply", "First.\n\nSecond.");
  await played;
  await Promise.resolve();
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("paused-after-first-paragraph");

  // Pre-call pending send + completion before acquiring suppression.
  rememberReadAloudSend("env", "thread", "pre-call-msg");
  noteReadAloudCompletion("env", "thread", "pre-call-run");
  expect(useReadAloud.getState().completion).toEqual({
    environmentId: "env",
    threadId: "thread",
    runId: "pre-call-run",
  });

  const release = acquireSuppression();
  expect(useReadAloud.getState()).toEqual({
    phase: "idle",
    messageId: null,
    error: null,
    completion: null,
  });

  // Unrelated stopReadAloud calls during the call must not lift suppression.
  stopReadAloud();
  expect(isReadAloudSuppressed()).toBe(true);

  // Pending/late automatic and manual playback attempts while suppressed are ignored.
  rememberReadAloudSend("env", "thread", "in-call-msg");
  noteReadAloudCompletion("env", "thread", "in-call-run");
  expect(useReadAloud.getState().completion).toBeNull();
  expect(consumeReadAloudSend("env", "thread", "in-call-msg")).toBe(false);
  startAutoReadAloud(prepared, "late-auto", "Should not play.");
  startReadAloud(prepared, "late-manual", "Should not play.");
  continueReadAloud();
  expect(audio.play).toHaveBeenCalledTimes(1);
  expect(useReadAloud.getState().phase).toBe("idle");

  // Releasing suppression does not resume stale paused playback or pre/in-call sends.
  release();
  continueReadAloud();
  expect(consumeReadAloudSend("env", "thread", "pre-call-msg")).toBe(false);
  expect(consumeReadAloudSend("env", "thread", "in-call-msg")).toBe(false);
  expect(useReadAloud.getState().completion).toBeNull();
  expect(useReadAloud.getState().phase).toBe("idle");
  expect(audio.play).toHaveBeenCalledTimes(1);
});

it("ref-counts overlapping suppression handles with idempotent release and restores ordinary playback after release", async () => {
  const { audio, nextPlay } = fakeAudio();

  const releaseA = acquireSuppression();
  const releaseB = acquireSuppression();
  expect(isReadAloudSuppressed()).toBe(true);

  // Releasing A multiple times must not release B's active suppression.
  releaseA();
  releaseA();
  expect(isReadAloudSuppressed()).toBe(true);
  startReadAloud(prepared, "still-blocked", "Still suppressed.");
  expect(audio.play).not.toHaveBeenCalled();

  // Releasing B lifts suppression; extra calls stay safe no-ops.
  releaseB();
  releaseB();
  expect(isReadAloudSuppressed()).toBe(false);

  // Ordinary manual playback works again after release.
  let played = nextPlay();
  startReadAloud(prepared, "manual-after", "Hello again.");
  await played;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(useReadAloud.getState().messageId).toBe("manual-after");
  audio.onended();
  expect(useReadAloud.getState().phase).toBe("idle");

  // Ordinary automatic send -> completion -> auto-read flow works again after release.
  rememberReadAloudSend("env", "thread", "fresh-msg");
  noteReadAloudCompletion("env", "thread", "fresh-run");
  expect(useReadAloud.getState().completion).toEqual({
    environmentId: "env",
    threadId: "thread",
    runId: "fresh-run",
  });
  expect(consumeReadAloudSend("env", "thread", "fresh-msg")).toBe(true);
  played = nextPlay();
  startAutoReadAloud(prepared, "auto-after", "Fresh reply.");
  await played;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(useReadAloud.getState().messageId).toBe("auto-after");
  expect(audio.play).toHaveBeenCalledTimes(2);
});
