import {
  questionHasAnswer,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import {
  resolveQuestionSend,
  skippedQuestionAnswer,
  type ThreadQuestionSubmission,
} from "@t3tools/client-runtime/composer-question-hold";
import type { ParagraphReaction } from "@t3tools/client-runtime/inline-replies";
import { useSyncExternalStore } from "react";

/**
 * The reply you are building inside a thread on iPhone: answers typed into the questions an agent
 * asked, and quick reactions to paragraphs of its messages. It lives for the app session, per
 * thread, so it survives scrolling and leaving the thread; the composer's Send carries it all.
 */
export interface InlineReplyDraft {
  readonly answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  readonly reactions: readonly ParagraphReaction[];
  /** The open-question set a send was held for; a new set of questions releases the hold. */
  readonly heldFor: string | null;
}

/** What a composer send carries from the thread, and how to put it back if it is not sent. */
export interface InlineReplySubmission extends ThreadQuestionSubmission {
  readonly reactions: readonly ParagraphReaction[];
  /** Puts the answers and reactions back in the thread after a failed send. */
  readonly restore: () => void;
}

const EMPTY: InlineReplyDraft = { answers: {}, reactions: [], heldFor: null };

const drafts = new Map<string, InlineReplyDraft>();
/** Question blocks on screen, per thread, for the "questions open" pill. */
const visibleBlocks = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(threadKey: string, change: (draft: InlineReplyDraft) => InlineReplyDraft) {
  const current = drafts.get(threadKey) ?? EMPTY;
  const next = change(current);
  if (next === current) return;
  if (next.reactions.length === 0 && Object.keys(next.answers).length === 0 && !next.heldFor) {
    drafts.delete(threadKey);
  } else {
    drafts.set(threadKey, next);
  }
  notify();
}

export function getInlineReplyDraft(threadKey: string): InlineReplyDraft {
  return drafts.get(threadKey) ?? EMPTY;
}

export function useInlineReplyDraft(threadKey: string): InlineReplyDraft {
  return useSyncExternalStore(subscribe, () => getInlineReplyDraft(threadKey));
}

/** A key for one set of open questions; a hold applies only to the set it was made for. */
export function openQuestionsKey(questions: readonly ThreadQuestion[]): string {
  return questions.map((question) => question.id).join("\n");
}

export function isInlineReplyHeld(draft: InlineReplyDraft, questions: readonly ThreadQuestion[]) {
  return draft.heldFor !== null && draft.heldFor === openQuestionsKey(questions);
}

export function setInlineQuestionAnswer(threadKey: string, answer: ThreadQuestionAnswer): void {
  update(threadKey, (draft) => ({
    ...draft,
    answers: { ...draft.answers, [answer.questionId]: answer },
  }));
}

export function holdInlineReply(threadKey: string, questions: readonly ThreadQuestion[]): void {
  const key = openQuestionsKey(questions);
  update(threadKey, (draft) => (draft.heldFor === key ? draft : { ...draft, heldFor: key }));
}

const samePlace = (
  a: ParagraphReaction,
  b: Pick<ParagraphReaction, "messageId" | "paragraphIndex">,
) => a.messageId === b.messageId && a.paragraphIndex === b.paragraphIndex;

/** One reaction per paragraph: a new choice replaces the old one. */
export function setParagraphReaction(threadKey: string, reaction: ParagraphReaction): void {
  update(threadKey, (draft) => {
    const index = draft.reactions.findIndex((existing) => samePlace(existing, reaction));
    const reactions =
      index === -1
        ? [...draft.reactions, reaction]
        : draft.reactions.map((existing, at) => (at === index ? reaction : existing));
    return { ...draft, reactions };
  });
}

export function removeParagraphReaction(
  threadKey: string,
  place: Pick<ParagraphReaction, "messageId" | "paragraphIndex">,
): void {
  update(threadKey, (draft) => {
    if (!draft.reactions.some((reaction) => samePlace(reaction, place))) return draft;
    return {
      ...draft,
      reactions: draft.reactions.filter((reaction) => !samePlace(reaction, place)),
    };
  });
}

/** A comment reaction with nothing typed yet is still being written, so it is not sent. */
export function sendableReactions(reactions: readonly ParagraphReaction[]): ParagraphReaction[] {
  return reactions.filter(
    (reaction) => reaction.kind !== "comment" || reaction.comment.trim().length > 0,
  );
}

/** Whether a send would carry anything from the thread itself, even with an empty composer. */
export function inlineReplyHasContent(
  draft: InlineReplyDraft,
  questions: readonly ThreadQuestion[],
): boolean {
  return (
    sendableReactions(draft.reactions).length > 0 ||
    questions.some((question) => questionHasAnswer(draft.answers[question.id]))
  );
}

export type InlineReplySendPlan =
  | { readonly kind: "hold" }
  | {
      readonly kind: "send";
      readonly questionAnswers: readonly ThreadQuestionAnswer[];
      readonly reactions: readonly ParagraphReaction[];
    };

/**
 * What the next Send carries. The first send past unanswered questions holds so you see them; the
 * next one skips the optional ones; required questions keep holding.
 */
export function planInlineReplySend(
  draft: InlineReplyDraft,
  questions: readonly ThreadQuestion[],
): InlineReplySendPlan {
  const decision = resolveQuestionSend({
    questions,
    answers: draft.answers,
    held: isInlineReplyHeld(draft, questions),
  });
  if (decision.kind === "hold") return { kind: "hold" };
  const answers: Record<string, ThreadQuestionAnswer> = { ...draft.answers };
  if (decision.kind === "skip-and-send") {
    for (const question of decision.skip) answers[question.id] = skippedQuestionAnswer(question);
  }
  return {
    kind: "send",
    questionAnswers: questions
      .map((question) => answers[question.id])
      .filter((answer): answer is ThreadQuestionAnswer => questionHasAnswer(answer)),
    reactions: sendableReactions(draft.reactions),
  };
}

/**
 * Takes the pending reply out of the thread as Send starts, so it disappears at once. Pass the
 * result to `restoreInlineReply` if the send does not go through.
 */
export function takeInlineReply(threadKey: string): InlineReplyDraft {
  const taken = getInlineReplyDraft(threadKey);
  update(threadKey, () => EMPTY);
  return taken;
}

/** Puts a reply that failed to send back as it was; anything added since stays too. */
export function restoreInlineReply(threadKey: string, taken: InlineReplyDraft): void {
  update(threadKey, (current) => ({
    answers: { ...taken.answers, ...current.answers },
    reactions: [
      ...taken.reactions.filter(
        (reaction) => !current.reactions.some((newer) => samePlace(newer, reaction)),
      ),
      ...current.reactions,
    ],
    heldFor: current.heldFor ?? taken.heldFor,
  }));
}

export type InlineReplySendStart =
  | { readonly kind: "hold" }
  | { readonly kind: "send"; readonly submission: InlineReplySubmission };

/**
 * Starts a composer send for a thread: holds when open questions still need you, otherwise takes
 * the answers and reactions out of the thread (they disappear at once) and returns what the send
 * carries. `submission.restore()` puts them back if the send fails; it acts once.
 */
export function beginInlineReplySend(
  threadKey: string,
  questions: readonly ThreadQuestion[],
): InlineReplySendStart {
  const plan = planInlineReplySend(getInlineReplyDraft(threadKey), questions);
  if (plan.kind === "hold") {
    holdInlineReply(threadKey, questions);
    return plan;
  }
  const taken = takeInlineReply(threadKey);
  let restored = false;
  return {
    kind: "send",
    submission: {
      questionAnswers: plan.questionAnswers,
      reactions: plan.reactions,
      restore: () => {
        if (restored) return;
        restored = true;
        restoreInlineReply(threadKey, taken);
      },
    },
  };
}

export function setQuestionBlockVisible(threadKey: string, blockId: string, visible: boolean) {
  const current = visibleBlocks.get(threadKey) ?? new Set<string>();
  if (current.has(blockId) === visible) return;
  const next = new Set(current);
  if (visible) next.add(blockId);
  else next.delete(blockId);
  if (next.size === 0) visibleBlocks.delete(threadKey);
  else visibleBlocks.set(threadKey, next);
  notify();
}

export function useAnyQuestionBlockVisible(threadKey: string): boolean {
  return useSyncExternalStore(subscribe, () => (visibleBlocks.get(threadKey)?.size ?? 0) > 0);
}

/** Tests only. */
export function resetInlineReplyDraftsForTest(): void {
  drafts.clear();
  visibleBlocks.clear();
  notify();
}
