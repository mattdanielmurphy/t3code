import {
  questionHasAnswer,
  questionRunStamp,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const withoutRun = ({ askedInRunId: _run, ...question }: ThreadQuestion) => question;

const MAX_OPEN_THREAD_QUESTIONS = 48;

/** Why a question was refused; agents get the message, so it says what to change. */
export class ThreadQuestionRejectedError extends Schema.TaggedError<ThreadQuestionRejectedError>()(
  "ThreadQuestionRejectedError",
  {
    reason: Schema.Literals(["missing_text", "id_reused", "duplicate_options", "too_many_open"]),
    message: Schema.String,
  },
) {}

/**
 * Adds questions to the open set. `askedInRunId` is the server's own stamp of the asking run;
 * an agent-supplied value is replaced, and a retried question keeps the run that first asked it.
 */
export function addThreadQuestions(
  open: readonly ThreadQuestion[],
  questions: readonly ThreadQuestion[],
  askedInRunId?: string | null,
): readonly ThreadQuestion[] {
  const result = new Map(open.map((question) => [question.id, question]));
  const stamp = askedInRunId ? questionRunStamp(askedInRunId) : null;
  for (const incoming of questions) {
    const question: ThreadQuestion = stamp
      ? { ...withoutRun(incoming), askedInRunId: stamp }
      : withoutRun(incoming);
    if (!question.id.trim() || !question.text.trim()) {
      throw new ThreadQuestionRejectedError({
        reason: "missing_text",
        message: "Each question needs an id and text.",
      });
    }
    const previous = result.get(question.id);
    if (previous && JSON.stringify(withoutRun(previous)) !== JSON.stringify(withoutRun(question))) {
      throw new ThreadQuestionRejectedError({
        reason: "id_reused",
        message: `Question id "${question.id}" is already open with different text or options, and an open id cannot be reused for a different question. Give the new question its own id.`,
      });
    }
    if (previous) continue;
    if (
      question.options &&
      new Set(question.options.map((option) => option.label)).size !== question.options.length
    ) {
      throw new ThreadQuestionRejectedError({
        reason: "duplicate_options",
        message: `Question "${question.id}" needs different option labels; two of its options share one.`,
      });
    }
    result.set(question.id, question);
  }
  if (result.size > MAX_OPEN_THREAD_QUESTIONS) {
    throw new ThreadQuestionRejectedError({
      reason: "too_many_open",
      message: `At most ${MAX_OPEN_THREAD_QUESTIONS} questions can be open at once, and this would make ${result.size}. Wait for answers or clear questions that no longer matter, then ask again.`,
    });
  }
  return [...result.values()];
}

export function resolveThreadQuestions(
  open: readonly ThreadQuestion[],
  answers: readonly ThreadQuestionAnswer[],
) {
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  if (byId.size !== answers.length)
    throw new Error("A question can only be answered once per message.");
  if (answers.some((answer) => !open.some((question) => question.id === answer.questionId))) {
    throw new Error(
      "Questions changed on another device. Review the open questions and send again.",
    );
  }
  const sections: string[] = [];
  for (const question of open) {
    const answer = byId.get(question.id);
    // Clients without the form (mobile, older builds) send no answers; the question stays open.
    if (question.required && answer?.skipped) {
      throw new Error(
        "Required questions can't be skipped. The agent needs these decisions to continue.",
      );
    }
    if (!answer) continue;
    if (!questionHasAnswer(answer))
      throw new Error("Choose an answer, enter Other, or skip the question.");
    if (answer.skipped && (answer.selections.length || answer.text.trim())) {
      throw new Error("A skipped question cannot also contain an answer.");
    }
    if (
      (!question.multiSelect && answer.selections.length > 1) ||
      new Set(answer.selections).size !== answer.selections.length ||
      answer.selections.some((label) => !question.options?.some((option) => option.label === label))
    ) {
      throw new Error("Choose from the question's options or enter an Other answer.");
    }
    const value = answer.skipped
      ? "Skipped"
      : [...answer.selections, answer.text.trim()].filter(Boolean).join("; ");
    sections.push(`> ${question.text.replaceAll("\n", "\n> ")}\n\n${value}`);
  }
  return {
    openQuestions: open.filter((question) => !byId.has(question.id)),
    section: sections.length ? `## Answers\n\n${sections.join("\n\n")}` : "",
  };
}
