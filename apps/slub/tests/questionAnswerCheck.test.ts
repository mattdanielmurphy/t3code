import { expect, it } from "vite-plus/test";
import {
  ANSWERED_IN_MESSAGE,
  QUESTION_ANSWER_CHECK_SYSTEM,
  buildQuestionCheckPrompt,
  checkQuestionAnswers,
  parseQuestionCheckReply,
  resolveCheckedQuestions,
  type QuestionToCheck,
} from "../questionAnswerCheck.ts";

type Call = { url: string; body: Record<string, any> };

function mockFetch(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const call = { url, body: JSON.parse(String(init.body)) as Record<string, any> };
    calls.push(call);
    return reply(call);
  };
  return { fetch, calls };
}

const answer = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

const format: QuestionToCheck = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON" }, { label: "CSV" }],
};
const migrate: QuestionToCheck = { id: "migrate", text: "Run the migration now?", required: true };
const groqOnly = async () => ({ groq: "gsk_test" });
const both = async () => ({ groq: "gsk_test", openrouter: "sk-or-test" });

it("puts the questions with their options, then the typed reply, in the prompt", () => {
  const prompt = buildQuestionCheckPrompt([format, migrate], "  csv please  ");
  expect(prompt).toContain("- id format: Which format?\n   Options: JSON | CSV");
  expect(prompt).toContain("- id migrate: Run the migration now?");
  expect(prompt).toContain("<<<\ncsv please\n>>>");
  expect(QUESTION_ANSWER_CHECK_SYSTEM).toContain("When unsure, say unanswered");
});

it("reads one verdict per question and treats missing or odd ones as unanswered", () => {
  const verdicts = parseQuestionCheckReply(
    'Here you go: {"verdicts":[{"id":"format","verdict":" Answered "},{"id":"other","verdict":"moot"}]}',
    [format, migrate],
  );
  expect(verdicts).toEqual([
    { questionId: "format", verdict: "answered" },
    { questionId: "migrate", verdict: "unanswered" },
  ]);
  expect(parseQuestionCheckReply("no json here", [format])).toBeNull();
  expect(parseQuestionCheckReply('{"verdicts":"x"}', [format])).toBeNull();
});

it("asks Groq once per check and returns its verdicts", async () => {
  const { fetch, calls } = mockFetch(() =>
    answer('{"verdicts":[{"id":"format","verdict":"answered"}]}'),
  );
  const result = await checkQuestionAnswers({
    questions: [format],
    draft: "CSV is fine",
    keys: groqOnly,
    fetch,
  });
  expect(result).toEqual({ verdicts: [{ questionId: "format", verdict: "answered" }] });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toContain("groq");
});

it("falls back to OpenRouter when Groq fails", async () => {
  const { fetch, calls } = mockFetch(({ url }) =>
    url.includes("groq")
      ? new Response("nope", { status: 500 })
      : answer('{"verdicts":[{"id":"format","verdict":"moot"}]}'),
  );
  const result = await checkQuestionAnswers({
    questions: [format],
    draft: "forget the export",
    keys: both,
    fetch,
  });
  expect(result.verdicts).toEqual([{ questionId: "format", verdict: "moot" }]);
  expect(result.failure).toBeUndefined();
  expect(calls).toHaveLength(2);
});

it("reports every question unanswered, with a reason, when nothing can be checked", async () => {
  const noKey = await checkQuestionAnswers({
    questions: [format],
    draft: "csv",
    keys: async () => ({}),
  });
  expect(noKey).toMatchObject({
    verdicts: [{ questionId: "format", verdict: "unanswered" }],
    failure: "no key",
  });
  const badReply = await checkQuestionAnswers({
    questions: [format],
    draft: "csv",
    keys: groqOnly,
    fetch: mockFetch(() => answer("I cannot help")).fetch,
  });
  expect(badReply.failure).toContain("bad reply");
  const empty = await checkQuestionAnswers({ questions: [format], draft: "   ", keys: groqOnly });
  expect(empty.failure).toBe("nothing to check");
});

it("gives up inside the time budget", async () => {
  const { fetch } = mockFetch(() => new Promise<Response>(() => {}));
  const result = await checkQuestionAnswers({
    questions: [format],
    draft: "csv",
    keys: groqOnly,
    fetch,
    timeoutMs: 60,
  });
  expect(result.failure).toBe("timeout");
});

it("sends at once when every open question is answered or moot", () => {
  const optional: QuestionToCheck = { id: "tone", text: "Tone?" };
  const decision = resolveCheckedQuestions([format, optional], {
    verdicts: [
      { questionId: "format", verdict: "answered" },
      { questionId: "tone", verdict: "moot" },
    ],
  });
  expect(decision).toEqual({
    kind: "send",
    answers: [
      { questionId: "format", selections: [], text: ANSWERED_IN_MESSAGE, skipped: false },
      { questionId: "tone", selections: [], text: "", skipped: true },
    ],
  });
});

it("holds when any question is still unanswered or the check failed", () => {
  expect(
    resolveCheckedQuestions([format, migrate], {
      verdicts: [
        { questionId: "format", verdict: "answered" },
        { questionId: "migrate", verdict: "unanswered" },
      ],
    }),
  ).toEqual({ kind: "hold" });
  expect(
    resolveCheckedQuestions([format], {
      verdicts: [{ questionId: "format", verdict: "answered" }],
      failure: "timeout",
    }),
  ).toEqual({ kind: "hold" });
  expect(resolveCheckedQuestions([], { verdicts: [] })).toEqual({ kind: "hold" });
});

it("skips a required question only on answered, never on moot", () => {
  expect(
    resolveCheckedQuestions([migrate], { verdicts: [{ questionId: "migrate", verdict: "moot" }] }),
  ).toEqual({ kind: "hold" });
  expect(
    resolveCheckedQuestions([migrate], {
      verdicts: [{ questionId: "migrate", verdict: "answered" }],
    }),
  ).toEqual({
    kind: "send",
    answers: [{ questionId: "migrate", selections: [], text: ANSWERED_IN_MESSAGE, skipped: false }],
  });
});
