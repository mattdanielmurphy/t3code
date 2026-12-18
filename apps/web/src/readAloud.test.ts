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
} from "./readAloud";
import { runEnvironmentSpeech } from "./speech/runEnvironmentSpeech";
vi.mock("./speech/runEnvironmentSpeech", () => ({ runEnvironmentSpeech: vi.fn() }));
const clientSettings = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock("./hooks/useSettings", () => ({
  getClientSettings: () => clientSettings.current ?? DEFAULT_CLIENT_SETTINGS,
  persistClientSettingsPatch: vi.fn(),
}));
vi.mock("./i18n/messages", () => ({ m: (message: string) => message }));
const prepared = {} as PreparedConnection;
afterEach(() => {
  clientSettings.current = null;
  stopReadAloud();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(runEnvironmentSpeech).mockReset();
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
