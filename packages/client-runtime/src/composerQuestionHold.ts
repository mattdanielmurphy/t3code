import {
  questionHasAnswer,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";

export interface ThreadQuestionSubmission {
  readonly questionAnswers: readonly ThreadQuestionAnswer[];
  readonly answersOnly?: boolean;
}

/**
 * The first send past unanswered questions is held so the user sees them; once held, the next send
 * skips the optional ones, exactly like "Send anyway". Required questions always keep holding.
 */
export function resolveQuestionSend(input: {
  readonly questions: readonly ThreadQuestion[];
  readonly answers: Readonly<Record<string, ThreadQuestionAnswer>> | undefined;
  readonly held: boolean;
}):
  | { readonly kind: "send" }
  | { readonly kind: "hold" }
  | { readonly kind: "skip-and-send"; readonly skip: readonly ThreadQuestion[] } {
  const unanswered = input.questions.filter(
    (question) => !questionHasAnswer(input.answers?.[question.id]),
  );
  if (unanswered.length === 0) return { kind: "send" };
  if (!input.held || unanswered.some((question) => question.required)) return { kind: "hold" };
  return { kind: "skip-and-send", skip: unanswered };
}

export const skippedQuestionAnswer = (question: ThreadQuestion): ThreadQuestionAnswer => ({
  questionId: question.id,
  selections: [],
  text: "",
  skipped: true,
});
