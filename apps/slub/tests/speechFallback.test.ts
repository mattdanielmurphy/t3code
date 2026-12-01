import { expect, it, vi } from "vite-plus/test";
import { withSpeechFallback } from "../groqFallback";

it.each(["openrouter", "groq", "environment"])(
  "uses saved alternatives in order after %s fails",
  async (primaryProvider) => {
    const calls: string[] = [];
    const original = new Error("OpenRouter reached a usage limit");
    const used = vi.fn();
    const result = await withSpeechFallback({
      signal: new AbortController().signal,
      primaryProvider,
      primary: async () => {
        throw original;
      },
      fallbacks: ["groq", "openrouter", "apple"].map((provider) => ({
        provider,
        available: () => true,
        onUsed: used,
        transcribe: async () => {
          calls.push(provider);
          if (provider !== "apple") throw new Error("quota");
          return "saved words";
        },
      })),
    });
    expect(result).toBe("saved words");
    expect(calls).toEqual(
      ["groq", "openrouter", "apple"].filter((provider) => provider !== primaryProvider),
    );
    expect(used).toHaveBeenCalledExactlyOnceWith(original);
  },
);

it("skips missing keys, stops after success, and never sends fallback audio after cancellation", async () => {
  const abort = new AbortController();
  const send = vi.fn(async () => "groq text");
  const used = vi.fn();
  const alternatives = [
    { provider: "missing", available: () => false, transcribe: send, onUsed: used },
    { provider: "groq", available: () => true, transcribe: send, onUsed: used },
    { provider: "apple", available: () => true, transcribe: send, onUsed: used },
  ];
  await expect(
    withSpeechFallback({
      signal: abort.signal,
      primaryProvider: "openrouter",
      primary: async () => {
        throw new Error("quota");
      },
      fallbacks: alternatives,
    }),
  ).resolves.toBe("groq text");
  expect(send).toHaveBeenCalledOnce();
  abort.abort();
  await expect(
    withSpeechFallback({
      signal: abort.signal,
      primaryProvider: "openrouter",
      primary: async () => {
        throw new Error("quota");
      },
      fallbacks: alternatives,
    }),
  ).rejects.toBe(abort.signal.reason);
  expect(send).toHaveBeenCalledOnce();
});

it("preserves the original destination error when all fallbacks fail and leaves successful requests alone", async () => {
  const original = new Error("usage limit");
  const send = vi.fn(async () => {
    throw new Error("fallback unavailable");
  });
  const onUsed = vi.fn();
  const input = {
    signal: new AbortController().signal,
    primaryProvider: "openrouter",
    primary: async () => {
      throw original;
    },
    fallbacks: [{ provider: "groq", available: () => true, transcribe: send, onUsed }],
  };
  await expect(withSpeechFallback(input)).rejects.toBe(original);
  expect(onUsed).not.toHaveBeenCalled();
  send.mockClear();
  await expect(
    withSpeechFallback({ ...input, primary: async () => "primary words" }),
  ).resolves.toBe("primary words");
  expect(send).not.toHaveBeenCalled();
});

it("sends a recording's later segments straight to the fallback that worked", async () => {
  let preferred: string | undefined;
  const primary = vi.fn(async () => {
    throw new Error("OpenRouter reached a usage limit");
  });
  const groq = vi.fn(async () => "words");
  for (let segment = 0; segment < 3; segment++)
    await expect(
      withSpeechFallback({
        signal: new AbortController().signal,
        primaryProvider: "openrouter",
        primary,
        preferred,
        onFallbackWorked: (provider) => {
          preferred = provider;
        },
        fallbacks: [{ provider: "groq", available: () => true, transcribe: groq, onUsed: vi.fn() }],
      }),
    ).resolves.toBe("words");
  expect(primary).toHaveBeenCalledOnce();
  expect(groq).toHaveBeenCalledTimes(3);
});

it("returns to the primary and other fallbacks when the remembered fallback fails", async () => {
  const calls: string[] = [];
  const result = await withSpeechFallback({
    signal: new AbortController().signal,
    primaryProvider: "openrouter",
    preferred: "groq",
    primary: async () => {
      calls.push("openrouter");
      throw new Error("quota");
    },
    fallbacks: ["groq", "apple"].map((provider) => ({
      provider,
      available: () => true,
      onUsed: vi.fn(),
      transcribe: async () => {
        calls.push(provider);
        if (provider === "groq") throw new Error("groq quota");
        return "apple words";
      },
    })),
  });
  expect(result).toBe("apple words");
  expect(calls).toEqual(["groq", "openrouter", "apple"]);
});
