import { expect, it } from "vite-plus/test";
import { CLASSIFIER_MODELS } from "../classifierModels.ts";
import {
  PROJECT_GUESS,
  applyOriginBias,
  buildProjectGuessPrompt,
  guessProject,
  limitCandidates,
  parseProjectGuessReply,
  type ProjectGuessCandidate,
} from "../projectGuess.ts";

type Call = { url: string; body: Record<string, any>; headers: Record<string, string> };

function mockFetch(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const call = {
      url,
      body: JSON.parse(String(init.body)) as Record<string, any>,
      headers: init.headers as Record<string, string>,
    };
    calls.push(call);
    return reply(call);
  };
  return { fetch, calls };
}

const answer = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

const projects: ProjectGuessCandidate[] = [
  { id: "proj-recipes", name: "Recipes", folder: "recipes", recentThreadTitles: ["Pasta page"] },
  {
    id: "proj-garden",
    name: "Garden",
    folder: "garden-app",
    recentThreadTitles: ["Watering rota"],
  },
  { id: "proj-music", name: "Music", folder: "music", recentThreadTitles: [] },
];
const groqOnly = async () => ({ groq: "gsk_test" });
const openRouterOnly = async () => ({ openrouter: "sk-or-test" });
const both = async () => ({ groq: "gsk_test", openrouter: "sk-or-test" });

it("resolves short ids, real ids and names to real project ids", () => {
  const reply = parseProjectGuessReply(
    '{"projectId":"P2","confidence":0.9,"alternatives":["Recipes","proj-music","nope"],"reason":"It is about watering."}',
    projects,
  );
  expect(reply).toEqual({
    projectId: "proj-garden",
    confidence: 0.9,
    alternatives: ["proj-recipes", "proj-music"],
    reason: "It is about watering",
  });
});

it("rejects replies it cannot use", () => {
  expect(parseProjectGuessReply("no idea", projects)).toBeNull();
  expect(parseProjectGuessReply('{"projectId":"P1"}', projects)).toBeNull();
  expect(parseProjectGuessReply('{"projectId":7,"confidence":1}', projects)).toBeNull();
});

it("never invents a project the list does not have", () => {
  const reply = parseProjectGuessReply('{"projectId":"P9","confidence":1,"reason":"x"}', projects);
  expect(reply?.projectId).toBeNull();
});

it("lets the project the user just left win a close call it was a candidate in", () => {
  const close = {
    projectId: "proj-garden",
    confidence: 0.55,
    alternatives: ["proj-recipes"],
    reason: "",
  };
  expect(applyOriginBias(close, "proj-recipes")).toMatchObject({
    projectId: "proj-recipes",
    originBias: true,
  });
});

it("keeps a confident, clearly different project over the origin", () => {
  const sure = {
    projectId: "proj-garden",
    confidence: 0.92,
    alternatives: ["proj-recipes"],
    reason: "",
  };
  expect(applyOriginBias(sure, "proj-recipes")).toMatchObject({
    projectId: "proj-garden",
    originBias: false,
  });
});

it("does not pull toward an origin the model never thought plausible", () => {
  const close = { projectId: "proj-garden", confidence: 0.55, alternatives: [], reason: "" };
  expect(applyOriginBias(close, "proj-recipes").projectId).toBe("proj-garden");
});

it("treats low confidence and a null project as no guess", () => {
  expect(
    applyOriginBias(
      { projectId: "proj-garden", confidence: 0.2, alternatives: [], reason: "" },
      null,
    ).projectId,
  ).toBeNull();
  expect(
    applyOriginBias({ projectId: null, confidence: 0.9, alternatives: [], reason: "" }, null)
      .projectId,
  ).toBeNull();
});

it("tells the model where the user just was and sends no paths", () => {
  const prompt = buildProjectGuessPrompt(
    { text: "water the tomatoes", originProjectId: "proj-recipes", projects },
    { imagesAttached: false },
  );
  expect(prompt).toContain("The user was just working in: P1 (Recipes)");
  expect(prompt).toContain("folder: garden-app");
  expect(prompt).toContain('recent threads: "Watering rota"');
  expect(prompt).not.toContain("/");
  expect(prompt).toContain("water the tomatoes");
});

it("clips long text and keeps an origin that fell off the project list", () => {
  const many = Array.from({ length: 60 }, (_, index) => ({
    id: `p${index}`,
    name: `Project ${index}`,
    folder: `f${index}`,
    recentThreadTitles: [],
  }));
  const limited = limitCandidates(many, "p55");
  expect(limited).toHaveLength(PROJECT_GUESS.maxProjects);
  expect(limited.at(-1)?.id).toBe("p55");
  const prompt = buildProjectGuessPrompt(
    { text: "x".repeat(5000), projects: many },
    { imagesAttached: false },
  );
  expect(prompt).toContain(`first ${PROJECT_GUESS.textChars} shown`);
  expect(prompt.length).toBeLessThan(PROJECT_GUESS.textChars + 6000);
});

it("asks Groq with text only and maps the answer to a project", async () => {
  const { fetch, calls } = mockFetch(() =>
    answer('{"projectId":"P2","confidence":0.9,"alternatives":[],"reason":"watering"}'),
  );
  const decision = await guessProject({
    text: "water the tomatoes",
    projects,
    keys: groqOnly,
    fetch,
  });
  expect(decision).toMatchObject({ projectId: "proj-garden", provider: "groq" });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe(CLASSIFIER_MODELS.groqUrl);
  expect(calls[0]!.body.model).toBe(CLASSIFIER_MODELS.groqModel);
});

it("sends screenshots to OpenRouter's Gemini, never to Groq", async () => {
  const { fetch, calls } = mockFetch(() =>
    answer('{"projectId":"P3","confidence":0.8,"alternatives":[],"reason":"sheet music"}'),
  );
  const decision = await guessProject({
    text: "",
    images: ["data:image/jpeg;base64,AAAA"],
    projects,
    keys: both,
    fetch,
  });
  expect(decision).toMatchObject({ projectId: "proj-music", provider: "openrouter" });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe(CLASSIFIER_MODELS.openRouterUrl);
  expect(calls[0]!.body.model).toBe(CLASSIFIER_MODELS.openRouterModel);
  expect(JSON.stringify(calls[0]!.body.messages)).toContain("data:image/jpeg;base64,AAAA");
});

it("sends at most two images", async () => {
  const { fetch, calls } = mockFetch(() => answer('{"projectId":null,"confidence":0,"reason":""}'));
  await guessProject({
    text: "look",
    images: ["data:image/jpeg;base64,1", "data:image/jpeg;base64,2", "data:image/jpeg;base64,3"],
    projects,
    keys: openRouterOnly,
    fetch,
  });
  const body = JSON.stringify(calls[0]!.body.messages);
  expect(body).toContain("base64,2");
  expect(body).not.toContain("base64,3");
});

it("judges the text alone when images come with no OpenRouter key", async () => {
  const { fetch, calls } = mockFetch(() =>
    answer('{"projectId":"P1","confidence":0.8,"alternatives":[],"reason":"pasta"}'),
  );
  const decision = await guessProject({
    text: "pasta recipe",
    images: ["data:image/jpeg;base64,AAAA"],
    projects,
    keys: groqOnly,
    fetch,
  });
  expect(decision.projectId).toBe("proj-recipes");
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe(CLASSIFIER_MODELS.groqUrl);
  expect(JSON.stringify(calls[0]!.body.messages)).not.toContain("base64");
});

it("makes no call for an image-only draft without an OpenRouter key", async () => {
  const { fetch, calls } = mockFetch(() => answer("{}"));
  const decision = await guessProject({
    text: "",
    images: ["data:image/jpeg;base64,AAAA"],
    projects,
    keys: groqOnly,
    fetch,
  });
  expect(decision.projectId).toBeNull();
  expect(calls).toHaveLength(0);
});

it("makes no call for an empty draft or when there are no projects", async () => {
  const { fetch, calls } = mockFetch(() => answer("{}"));
  expect((await guessProject({ text: "  ", projects, keys: both, fetch })).projectId).toBeNull();
  expect(
    (await guessProject({ text: "hi", projects: [], keys: both, fetch })).projectId,
  ).toBeNull();
  expect(calls).toHaveLength(0);
});

it("falls back to OpenRouter when Groq fails", async () => {
  const { fetch, calls } = mockFetch((call) =>
    call.url === CLASSIFIER_MODELS.groqUrl
      ? new Response("nope", { status: 500 })
      : answer('{"projectId":"P1","confidence":0.9,"alternatives":[],"reason":"pasta"}'),
  );
  const decision = await guessProject({ text: "pasta", projects, keys: both, fetch });
  expect(decision).toMatchObject({ projectId: "proj-recipes", provider: "openrouter" });
  expect(calls).toHaveLength(2);
});

it("applies the origin lean end to end", async () => {
  const { fetch } = mockFetch(() =>
    answer('{"projectId":"P2","confidence":0.5,"alternatives":["P1"],"reason":"could be either"}'),
  );
  const decision = await guessProject({
    text: "plan the week",
    originProjectId: "proj-recipes",
    projects,
    keys: groqOnly,
    fetch,
  });
  expect(decision).toMatchObject({ projectId: "proj-recipes", originBias: true });
});

it("gives no guess, and never throws, on a bad reply, a missing key or a timeout", async () => {
  const bad = mockFetch(() => answer("not json"));
  expect(
    (await guessProject({ text: "x", projects, keys: groqOnly, fetch: bad.fetch })).projectId,
  ).toBeNull();
  const noKeys = await guessProject({
    text: "x",
    projects,
    keys: async () => ({}),
    fetch: bad.fetch,
  });
  expect(noKeys).toMatchObject({ projectId: null, failure: "no usable key" });
  const slow = mockFetch(() => new Promise<Response>(() => {}));
  const timedOut = await guessProject({
    text: "x",
    projects,
    keys: groqOnly,
    fetch: slow.fetch,
    timeoutMs: 30,
  });
  expect(timedOut).toMatchObject({ projectId: null, failure: "timeout" });
});
