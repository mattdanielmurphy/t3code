import type { SpeechStreamText } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { previewWithoutFillers, startAppleLive } from "../appleSpeechLive";
import type { AppleSpeechLiveBridge } from "../appleSpeechLiveContract";

function fakeBridge(started: Promise<number | null>) {
  const textListeners = new Set<(id: number, text: SpeechStreamText) => void>();
  const doneListeners = new Set<(id: number, ok: boolean) => void>();
  const calls: string[] = [];
  const bridge: AppleSpeechLiveBridge = {
    start: vi.fn(() => started),
    feed: (id, pcm) => calls.push(`feed ${id} ${pcm[0]}`),
    end: (id) => calls.push(`end ${id}`),
    stop: (id) => calls.push(`stop ${id}`),
    onText: (listener) => {
      textListeners.add(listener);
      return () => textListeners.delete(listener);
    },
    onDone: (listener) => {
      doneListeners.add(listener);
      return () => doneListeners.delete(listener);
    },
  };
  return {
    bridge,
    calls,
    text: (id: number, text: SpeechStreamText) => textListeners.forEach((send) => send(id, text)),
    done: (id: number, ok: boolean) => doneListeners.forEach((send) => send(id, ok)),
    listening: () => textListeners.size + doneListeners.size,
  };
}

it("queues audio until the helper starts and shows only its own words", async () => {
  const started = Promise.withResolvers<number | null>();
  const fake = fakeBridge(started.promise);
  const onText = vi.fn();
  const onFail = vi.fn();
  const live = startAppleLive({ locale: "en-CA", bridge: fake.bridge, onText, onFail })!;
  live.feed(new Float32Array([1]));
  live.feed(new Float32Array([2]));
  expect(fake.bridge.start).toHaveBeenCalledWith("en-CA");
  expect(fake.calls).toEqual([]);
  started.resolve(7);
  await started.promise;
  await Promise.resolve();
  expect(fake.calls).toEqual(["feed 7 1", "feed 7 2"]);
  fake.text(6, { committed: "someone else", tentative: "" });
  fake.text(7, { committed: "hello", tentative: " wor" });
  expect(onText.mock.calls).toEqual([[{ committed: "hello", tentative: " wor" }]]);
  live.feed(new Float32Array([3]));
  live.close();
  live.feed(new Float32Array([4]));
  expect(fake.calls).toEqual(["feed 7 1", "feed 7 2", "feed 7 3", "end 7"]);
  fake.text(7, { committed: "hello world", tentative: "" });
  fake.done(7, true);
  expect(onText).toHaveBeenLastCalledWith({ committed: "hello world", tentative: "" });
  expect(onFail).not.toHaveBeenCalled();
  expect(fake.listening()).toBe(0);
});

it("ends a recording that stopped before the helper started", async () => {
  const fake = fakeBridge(Promise.resolve(3));
  const live = startAppleLive({
    locale: "en-US",
    bridge: fake.bridge,
    onText: vi.fn(),
    onFail: vi.fn(),
  })!;
  live.feed(new Float32Array([5]));
  live.close();
  await Promise.resolve();
  await Promise.resolve();
  expect(fake.calls).toEqual(["feed 3 5", "end 3"]);
});

it("reports a preview that cannot start or stops early, but not one that was cancelled", async () => {
  const unsupported = fakeBridge(Promise.resolve(null));
  const onUnsupported = vi.fn();
  startAppleLive({
    locale: "xx",
    bridge: unsupported.bridge,
    onText: vi.fn(),
    onFail: onUnsupported,
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(onUnsupported).toHaveBeenCalledOnce();
  expect(unsupported.listening()).toBe(0);

  const crashed = fakeBridge(Promise.resolve(1));
  const onCrash = vi.fn();
  startAppleLive({ locale: "en-US", bridge: crashed.bridge, onText: vi.fn(), onFail: onCrash });
  await Promise.resolve();
  await Promise.resolve();
  crashed.done(1, true);
  expect(onCrash).toHaveBeenCalledOnce();

  const late = Promise.withResolvers<number | null>();
  const cancelled = fakeBridge(late.promise);
  const onText = vi.fn();
  const onCancelFail = vi.fn();
  const live = startAppleLive({
    locale: "en-US",
    bridge: cancelled.bridge,
    onText,
    onFail: onCancelFail,
  })!;
  live.cancel();
  late.resolve(9);
  await late.promise;
  await Promise.resolve();
  expect(cancelled.calls).toEqual(["stop 9"]);
  cancelled.text(9, { committed: "late", tentative: "" });
  cancelled.done(9, false);
  expect(onText).not.toHaveBeenCalled();
  expect(onCancelFail).not.toHaveBeenCalled();
});

it("is unavailable without the desktop bridge", () => {
  vi.stubGlobal("window", {});
  try {
    expect(startAppleLive({ locale: "en-US", onText: vi.fn(), onFail: vi.fn() })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("drops fillers from live words without touching real words or spacing", () => {
  expect(
    previewWithoutFillers(
      {
        committed: "Um, so I bought an umbrella. Uh, then the uhaul broke, hmm.",
        tentative: " erm uh",
      },
      "en-CA",
    ),
  ).toEqual({ committed: "So I bought an umbrella. Then the uhaul broke.", tentative: "" });
  expect(previewWithoutFillers({ committed: "We should", tentative: " um go" }, "en")).toEqual({
    committed: "We should",
    tentative: " go",
  });
  // Deepgram's tentative words arrive trimmed: they still get their space after the committed ones.
  expect(previewWithoutFillers({ committed: "Hello there.", tentative: "uh how" }, "en")).toEqual({
    committed: "Hello there.",
    tentative: " how",
  });
  expect(previewWithoutFillers({ committed: "", tentative: "Um, iPhone first" }, "en")).toEqual({
    committed: "",
    tentative: "iPhone first",
  });
  expect(
    previewWithoutFillers({ committed: "First line.\nUm, second", tentative: "" }, "en"),
  ).toEqual({ committed: "First line.\nSecond", tentative: "" });
  expect(
    previewWithoutFillers(
      { committed: "Uh-huh, mm hmm. The design is, um, too busy. Ummm okay", tentative: "" },
      "en",
    ),
  ).toEqual({ committed: "Uh-huh, mm hmm. The design is, too busy. Okay", tentative: "" });
  // "um" is Portuguese for "one".
  expect(previewWithoutFillers({ committed: "Comprei um livro", tentative: "" }, "pt-BR")).toEqual({
    committed: "Comprei um livro",
    tentative: "",
  });
});
