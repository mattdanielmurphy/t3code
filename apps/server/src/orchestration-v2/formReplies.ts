import {
  questionHasAnswer,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";

const withoutRun = ({ askedInRunId: _run, ...question }: ThreadQuestion) => question;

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
  for (const incoming of questions) {
    const question: ThreadQuestion = askedInRunId
      ? { ...withoutRun(incoming), askedInRunId }
      : withoutRun(incoming);
    if (!question.id.trim() || !question.text.trim())
      throw new Error("Questions need an id and text.");
    const previous = result.get(question.id);
    if (previous && JSON.stringify(withoutRun(previous)) !== JSON.stringify(withoutRun(question))) {
      throw new Error("An open question id cannot be reused for a different question.");
    }
    if (previous) continue;
    if (
      question.options &&
      new Set(question.options.map((option) => option.label)).size !== question.options.length
    ) {
      throw new Error("Question option labels must be unique.");
    }
    result.set(question.id, question);
  }
  if (result.size > 48) throw new Error("Answer open questions before adding more.");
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
