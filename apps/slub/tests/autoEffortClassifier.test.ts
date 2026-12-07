import { expect, it } from "vite-plus/test";
import {
  AUTO_EFFORT_CLASSIFIER,
  buildClassifierPrompt,
  classifyAutoEffort,
  parseClassifierReply,
} from "../autoEffortClassifier.ts";

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

function mockFetch(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const call = {
      url,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
      headers: init.headers as Record<string, string>,
    };
    calls.push(call);
    return reply(call);
  };
  return { fetch, calls };
}

const answer = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const groqOnly = async () => ({ groq: "gsk_test" });

it("uses the model's tier and reason from a good JSON reply", async () => {
  const { fetch, calls } = mockFetch(() =>
    answer('{"tier":"high","reason":"Several build tasks at once."}'),
  );
  const decision = await classifyAutoEffort({
    text: "do these four things",
    keys: groqOnly,
    fetch,
  });
  expect(decision).toMatchObject({
    tier: "high",
    reason: "Several build tasks at once",
    source: "model",
    provider: "groq",
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe(AUTO_EFFORT_CLASSIFIER.groqUrl);
  expect(calls[0]!.body).toMatchObject({
    model: AUTO_EFFORT_CLASSIFIER.groqModel,
    temperature: 0,
    response_format: { type: "json_object" },
  });
  expect(calls[0]!.headers.authorization).toBe("Bearer gsk_test");
});

it("lets the model pick low", async () => {
  const { fetch } = mockFetch(() => answer('{"tier":"low","reason":"just thanks"}'));
  expect((await classifyAutoEffort({ text: "Good morning!", keys: groqOnly, fetch })).tier).toBe(
    "low",
  );
});

it("decides plain thanks locally and still classifies thanks with an attachment or a request", async () => {
  const { fetch, calls } = mockFetch(() => answer('{"tier":"normal","reason":"more context"}'));
  let keyReads = 0;
  const keys = async () => {
    keyReads++;
    return groqOnly();
  };
  expect(await classifyAutoEffort({ text: "Thank you so much!", keys, fetch })).toMatchObject({
    tier: "low",
    source: "local",
  });
  expect(keyReads).toBe(0);
  expect(calls).toHaveLength(0);
  for (const input of [
    { text: "Thanks!", attachments: [{ type: "image" }] },
    { text: "Thanks! Can you check the logs too?" },
  ]) {
    expect(await classifyAutoEffort({ ...input, keys, fetch })).toMatchObject({ source: "model" });
  }
  expect(calls).toHaveLength(2);
});

it("falls back to normal, never low, on a bad JSON reply", async () => {
  const { fetch } = mockFetch(() => answer("I think this is low effort"));
  const decision = await classifyAutoEffort({ text: "ok", keys: groqOnly, fetch });
  expect(decision).toMatchObject({ tier: "normal", source: "fallback" });
  const unknownTier = mockFetch(() => answer('{"tier":"tiny","reason":"x"}'));
  expect(
    (await classifyAutoEffort({ text: "ok", keys: groqOnly, fetch: unknownTier.fetch })).tier,
  ).toBe("normal");
});

it("falls back to normal when the call times out", async () => {
  const { fetch } = mockFetch(
    (call) =>
      new Promise<Response>(() => {
        void call;
      }),
  );
  const decision = await classifyAutoEffort({
    text: "ok",
    keys: groqOnly,
    fetch,
    timeoutMs: 50,
  });
  expect(decision).toMatchObject({ tier: "normal", source: "fallback", failure: "timeout" });
});

it("falls back to normal with no saved key, without calling anything", async () => {
  const { fetch, calls } = mockFetch(() => answer('{"tier":"low","reason":"x"}'));
  const decision = await classifyAutoEffort({
    text: "ok",
    keys: async () => ({ groq: "", openrouter: null }),
    fetch,
  });
  expect(decision).toMatchObject({ tier: "normal", source: "fallback", failure: "no key" });
  expect(calls).toHaveLength(0);
});

it("lets the rules raise the fallback to high, never lower it", async () => {
  const { fetch } = mockFetch(() => new Response("down", { status: 503 }));
  const list = "ideas:\n- fix the dark mode line\n- make the sync musical\n- add a sync jingle";
  expect((await classifyAutoEffort({ text: list, keys: groqOnly, fetch })).tier).toBe("high");
});

it("falls back to high for an explicit go-ahead after a substantial request", async () => {
  const { fetch } = mockFetch(() => new Response("limit", { status: 429 }));
  const classify = (text: string, earlier: string) =>
    classifyAutoEffort({
      text,
      history: [
        { role: "user", text: earlier },
        { role: "assistant", text: "I can do that. Shall I go ahead?" },
      ],
      keys: groqOnly,
      fetch,
    });
  const substantial = "Please debug and investigate the job queue failures.";
  expect(await classify("Okay, go ahead!", substantial)).toMatchObject({
    tier: "high",
    source: "fallback",
    reason: "continuing earlier work",
  });
  expect((await classify("Do it", "Rename the button.")).tier).toBe("normal");
  expect((await classify("How many days are in January?", substantial)).tier).toBe("normal");
});

it("short-circuits think-hard phrases to top without a call", async () => {
  const { fetch, calls } = mockFetch(() => answer('{"tier":"low","reason":"x"}'));
  const decision = await classifyAutoEffort({
    text: "ultrathink about the cache",
    keys: groqOnly,
    fetch,
  });
  expect(decision).toMatchObject({ tier: "top", source: "phrase" });
  expect(calls).toHaveLength(0);
});

it("uses OpenRouter when Groq has no key, and after Groq fails", async () => {
  const onlyRouter = mockFetch(() => answer('{"tier":"normal","reason":"one small task"}'));
  const decision = await classifyAutoEffort({
    text: "rename the button",
    keys: async () => ({ openrouter: "sk-or-test" }),
    fetch: onlyRouter.fetch,
  });
  expect(decision).toMatchObject({ tier: "normal", source: "model", provider: "openrouter" });
  expect(onlyRouter.calls[0]!.url).toBe(AUTO_EFFORT_CLASSIFIER.openRouterUrl);
  expect(onlyRouter.calls[0]!.body.model).toBe(AUTO_EFFORT_CLASSIFIER.openRouterModel);

  const both = mockFetch((call) =>
    call.url === AUTO_EFFORT_CLASSIFIER.groqUrl
      ? new Response("limit", { status: 429 })
      : answer('{"tier":"high","reason":"debugging"}'),
  );
  const after = await classifyAutoEffort({
    text: "why does sync drift",
    keys: async () => ({ groq: "gsk", openrouter: "sk-or" }),
    fetch: both.fetch,
  });
  expect(after).toMatchObject({ tier: "high", provider: "openrouter" });
  expect(both.calls.map((call) => call.url)).toEqual([
    AUTO_EFFORT_CLASSIFIER.groqUrl,
    AUTO_EFFORT_CLASSIFIER.openRouterUrl,
  ]);
});

it("sends only the last two user prompts and the last assistant reply, cut short", () => {
  const prompt = buildClassifierPrompt({
    text: "ok go",
    attachments: [{ type: "image", sizeBytes: 1000 }],
    history: [
      { role: "user", text: "first prompt (too old)" },
      { role: "assistant", text: "old reply" },
      { role: "user", text: "second prompt" },
      { role: "assistant", text: `${"x".repeat(5000)} Want me to rebuild the sync engine?` },
      { role: "user", text: "third prompt" },
      { role: "assistant", text: "still streaming", streaming: true },
    ],
  });
  expect(prompt).not.toContain("first prompt");
  expect(prompt).not.toContain("old reply");
  expect(prompt).not.toContain("still streaming");
  expect(prompt).toContain("[user] second prompt");
  expect(prompt).toContain("[user] third prompt");
  expect(prompt).toContain("Want me to rebuild the sync engine?");
  expect(prompt).toContain("an image");
  expect(prompt.length).toBeLessThan(3000);
  expect(prompt.indexOf("second prompt")).toBeLessThan(prompt.indexOf("rebuild the sync"));
});

it("parses replies with extra text and trims the reason to eight words", () => {
  expect(
    parseClassifierReply(
      'Sure: {"tier":"TOP","reason":"one two three four five six seven eight nine"}',
    ),
  ).toEqual({ tier: "top", reason: "one two three four five six seven eight" });
  expect(parseClassifierReply("{not json}")).toBeNull();
});
