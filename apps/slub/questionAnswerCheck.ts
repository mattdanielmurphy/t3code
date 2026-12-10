import {
  askChatModel,
  CLASSIFIER_MODELS,
  describeFailure,
  keyedProviders,
  type ClassifierFetch,
  type ClassifierKeys,
} from "./classifierModels.ts";

// Before the composer holds a send because open questions are unanswered, a small fast model reads
// the typed message and says per question whether it already answers it or makes it moot. Plain
// fetch, no Effect, like the Auto thinking classifier it shares models and keys with. Every
// failure is "unchecked": the caller falls back to the ordinary hold.

/** The knobs to tweak. */
export const QUESTION_ANSWER_CHECK = {
  ...CLASSIFIER_MODELS,
  /** Everything, key reads and both providers included, fits in this; the Send button waits for it. */
  timeoutMs: 2500,
  /** gpt-oss reasons before it answers, and those tokens count here. */
  maxTokens: 400,
  draftHeadChars: 3000,
  draftTailChars: 1000,
} as const;

export type QuestionVerdict = "answered" | "moot" | "unanswered";

export interface QuestionToCheck {
  readonly id: string;
  readonly text: string;
  readonly required?: boolean | undefined;
  readonly multiSelect?: boolean | undefined;
  readonly options?:
    | ReadonlyArray<{ readonly label: string; readonly description?: string | undefined }>
    | undefined;
}

export interface QuestionAnswerCheck {
  readonly verdicts: ReadonlyArray<{
    readonly questionId: string;
    readonly verdict: QuestionVerdict;
  }>;
  /** Why there is no verdict, for the log; absent when the model answered. */
  readonly failure?: string | undefined;
}

export const QUESTION_ANSWER_CHECK_SYSTEM = `An AI agent asked the user some questions. Instead of using the question form, the user typed a free-text reply. For each question, decide whether the reply deals with it.

Verdicts:
- answered: the reply clearly gives the answer, picks an option, delegates the choice, or rejects the proposed action. The reply can answer indirectly by giving an incompatible constraint or directing the agent to use a different approach. For example, "Find a free option" answers "Should I try the subscription?" without saying "no". Tone and wording do not affect whether the decision is clear.
- moot: the reply clearly changes direction so the question no longer matters (for example "scrap that, do something else", "forget the migration").
- unanswered: the reply says nothing about it, or it is unclear. When unsure, say unanswered.

A reply that is only about something else, a thanks, or a new unrelated request leaves the question unanswered. Judge each question on its own.

Reply with JSON only: {"verdicts":[{"id":"<question id>","verdict":"answered"|"moot"|"unanswered"}]} with one entry per question.`;

const VERDICTS: ReadonlyArray<QuestionVerdict> = ["answered", "moot", "unanswered"];

const cut = (text: string) => {
  const k = QUESTION_ANSWER_CHECK;
  return text.length <= k.draftHeadChars + k.draftTailChars
    ? text
    : `${text.slice(0, k.draftHeadChars)}\n[... cut ...]\n${text.slice(-k.draftTailChars)}`;
};

/** The user message the model reads: the open questions, then the typed reply. */
export function buildQuestionCheckPrompt(
  questions: ReadonlyArray<QuestionToCheck>,
  draft: string,
): string {
  const list = questions
    .map((question) => {
      const options = question.options?.length
        ? `\n   Options: ${question.options.map((option) => option.label).join(" | ")}`
        : "";
      return `- id ${question.id}: ${question.text}${options}`;
    })
    .join("\n");
  return `Questions:\n${list}\n\nThe user's typed reply:\n<<<\n${cut(draft.trim())}\n>>>`;
}

/**
 * Reads the model's JSON. One verdict per question; a question the model left out or mislabelled
 * is unanswered. Null when the reply is not usable JSON at all.
 */
export function parseQuestionCheckReply(
  content: string,
  questions: ReadonlyArray<QuestionToCheck>,
): QuestionAnswerCheck["verdicts"] | null {
  const json = content.match(/\{[\s\S]*\}/)?.[0];
  if (json === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const list = (parsed as { verdicts?: unknown } | null)?.verdicts;
  if (!Array.isArray(list)) return null;
  const byId = new Map<string, QuestionVerdict>();
  for (const entry of list as ReadonlyArray<{ id?: unknown; verdict?: unknown }>) {
    const verdict = typeof entry?.verdict === "string" ? entry.verdict.trim().toLowerCase() : "";
    if (typeof entry?.id === "string" && (VERDICTS as ReadonlyArray<string>).includes(verdict)) {
      byId.set(entry.id, verdict as QuestionVerdict);
    }
  }
  return questions.map((question) => ({
    questionId: question.id,
    verdict: byId.get(question.id) ?? "unanswered",
  }));
}

/**
 * Asks the model. Never throws: no key, an error, a bad reply or the time budget running out all
 * come back as `failure` with every question unanswered.
 */
export async function checkQuestionAnswers(input: {
  readonly questions: ReadonlyArray<QuestionToCheck>;
  readonly draft: string;
  readonly keys: () => Promise<ClassifierKeys>;
  readonly fetch?: ClassifierFetch | undefined;
  readonly timeoutMs?: number | undefined;
}): Promise<QuestionAnswerCheck> {
  const unchecked = (failure: string): QuestionAnswerCheck => ({
    verdicts: input.questions.map((question) => ({
      questionId: question.id,
      verdict: "unanswered",
    })),
    failure,
  });
  if (input.draft.trim() === "" || input.questions.length === 0)
    return unchecked("nothing to check");
  const signal = AbortSignal.timeout(input.timeoutMs ?? QUESTION_ANSWER_CHECK.timeoutMs);
  const timedOut = new Promise<"timeout">((resolve) =>
    signal.addEventListener("abort", () => resolve("timeout"), { once: true }),
  );
  const attempt = async (): Promise<QuestionAnswerCheck> => {
    const providers = keyedProviders(await input.keys());
    if (providers.length === 0) return unchecked("no key");
    const prompt = buildQuestionCheckPrompt(input.questions, input.draft);
    const failures: string[] = [];
    for (const { provider, key } of providers) {
      if (signal.aborted) break;
      try {
        const answer = await askChatModel({
          provider,
          key,
          system: QUESTION_ANSWER_CHECK_SYSTEM,
          user: prompt,
          maxTokens: QUESTION_ANSWER_CHECK.maxTokens,
          signal,
          fetcher: input.fetch ?? fetch,
        });
        if ("failure" in answer) {
          failures.push(answer.failure);
          continue;
        }
        const verdicts = parseQuestionCheckReply(answer.content, input.questions);
        if (verdicts !== null) return { verdicts };
        failures.push(`${provider} bad reply`);
      } catch (error) {
        failures.push(describeFailure(provider, error, signal.aborted));
      }
    }
    return unchecked(failures.join("; ") || "timeout");
  };
  const result = await Promise.race([attempt().catch(() => unchecked("error")), timedOut]);
  return result === "timeout" ? unchecked("timeout") : result;
}

/** What the agent reads under "Answers" for a question the typed message already dealt with. */
export const ANSWERED_IN_MESSAGE = "Answered in my message above.";

export interface CheckedQuestionAnswer {
  readonly questionId: string;
  readonly selections: readonly string[];
  readonly text: string;
  readonly skipped: boolean;
}

/**
 * Send straight away only when every unanswered question is cleared: required ones need "answered"
 * (the agent still needs that decision on "moot"), optional ones accept "answered" or "moot".
 * "Answered" is recorded as text because the server refuses to skip a required question.
 */
export function resolveCheckedQuestions(
  unanswered: ReadonlyArray<QuestionToCheck>,
  check: Pick<QuestionAnswerCheck, "verdicts" | "failure">,
):
  | { readonly kind: "send"; readonly answers: ReadonlyArray<CheckedQuestionAnswer> }
  | { readonly kind: "hold" } {
  if (check.failure !== undefined || unanswered.length === 0) return { kind: "hold" };
  const verdictOf = new Map(check.verdicts.map((entry) => [entry.questionId, entry.verdict]));
  const answers: CheckedQuestionAnswer[] = [];
  for (const question of unanswered) {
    const verdict = verdictOf.get(question.id) ?? "unanswered";
    if (verdict === "answered") {
      answers.push({
        questionId: question.id,
        selections: [],
        text: ANSWERED_IN_MESSAGE,
        skipped: false,
      });
    } else if (verdict === "moot" && !question.required) {
      answers.push({ questionId: question.id, selections: [], text: "", skipped: true });
    } else {
      return { kind: "hold" };
    }
  }
  return { kind: "send", answers };
}
