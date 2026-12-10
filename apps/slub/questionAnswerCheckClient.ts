import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import {
  resolveCheckedQuestions,
  type CheckedQuestionAnswer,
  type QuestionToCheck,
} from "./questionAnswerCheck.ts";
import {
  QUESTION_SUBSCRIPTION_CHECK_TIMEOUT_MS,
  type SlubQuestionCheckInput,
  type SlubQuestionCheckResult,
} from "./questionAnswerCheckContract.ts";

// Pressing Send with open questions and a typed message first asks a small fast model whether the
// message already answers them. The composer holds its Send button ("Checking your answer…") while
// that runs, and falls back to the ordinary "N questions unanswered" hold on any failure.

/** Allow for the server's response to reach the composer after classification. */
export const QUESTION_CHECK_CLIENT_TIMEOUT_MS = QUESTION_SUBSCRIPTION_CHECK_TIMEOUT_MS + 500;

/** The open-question shape the composer holds; declared here as the pinned upstream tag lacks the type. */
type ThreadQuestion = QuestionToCheck;

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// Added to `serverEnvironment` by the overlay at build time; the unmodified source lacks it.
const slubCommands = serverEnvironment as unknown as {
  readonly slubQuestionCheck: AtomCommand<
    EnvironmentInput<SlubQuestionCheckInput>,
    SlubQuestionCheckResult,
    unknown
  >;
};

const checking = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** True while a check for this draft is running; the Send button shows it as held. */
export function useQuestionCheckRunning(draftKey: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => checking.has(draftKey),
    () => false,
  );
}

/** True while any check runs; only picks the held Send button's label. */
export function useAnyQuestionCheckRunning(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => checking.size > 0,
    () => false,
  );
}

const toCheckInput = (question: ThreadQuestion): QuestionToCheck => ({
  id: question.id,
  text: question.text,
  ...(question.required === undefined ? {} : { required: question.required }),
  ...(question.multiSelect === undefined ? {} : { multiSelect: question.multiSelect }),
  ...(question.options === undefined
    ? {}
    : {
        options: question.options.map((option) => ({
          label: option.label,
          ...(option.description === undefined ? {} : { description: option.description }),
        })),
      }),
});

async function askServer(
  environmentId: EnvironmentId,
  questions: ReadonlyArray<ThreadQuestion>,
  draft: string,
): Promise<SlubQuestionCheckResult | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = runAtomCommand(
      appAtomRegistry,
      slubCommands.slubQuestionCheck,
      { environmentId, input: { questions: questions.map(toCheckInput), draft } },
      { reportFailure: false, reportDefect: false },
    ).then((result) => (result._tag === "Success" ? result.value : null));
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), QUESTION_CHECK_CLIENT_TIMEOUT_MS);
    });
    return await Promise.race([call, timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Starts the check and returns true, or returns false when there is nothing to check (no typed
 * text, or a check for this draft is already running) so the caller holds at once. Exactly one of
 * `send` or `hold` runs afterwards; neither runs when the draft or thread changed meanwhile.
 *
 * One request per send press, never per keystroke.
 */
export function startQuestionAnswerCheck(input: {
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly questions: ReadonlyArray<ThreadQuestion>;
  /** The questions the typed message would leave unanswered. */
  readonly unanswered: ReadonlyArray<ThreadQuestion>;
  readonly draft: string;
  /** False once the user moved to another thread or edited the message. */
  readonly isCurrent: () => boolean;
  readonly send: (answers: ReadonlyArray<CheckedQuestionAnswer>) => void;
  readonly hold: () => void;
}): boolean {
  if (input.draft.trim() === "" || input.unanswered.length === 0 || checking.has(input.draftKey)) {
    return false;
  }
  checking.add(input.draftKey);
  notify();
  void (async () => {
    const result = await askServer(input.environmentId, input.unanswered, input.draft);
    checking.delete(input.draftKey);
    notify();
    // The composer's send closure still reads "held" until React has re-rendered without it.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (!input.isCurrent()) return;
    const decision =
      result === null
        ? ({ kind: "hold" } as const)
        : resolveCheckedQuestions(input.unanswered.map(toCheckInput), result);
    if (decision.kind === "send") input.send(decision.answers);
    else input.hold();
  })().catch(() => {
    checking.delete(input.draftKey);
    notify();
    if (input.isCurrent()) input.hold();
  });
  return true;
}
