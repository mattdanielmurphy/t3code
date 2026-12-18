import type { ThreadQuestionAnswer } from "@t3tools/contracts";
import type { ParagraphReaction } from "@t3tools/client-runtime/inline-replies";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

/**
 * What the user has answered and reacted to inside a thread, waiting for the next Send. The
 * timeline writes it (fields live inside agent messages) and the composer sends it, so it lives
 * outside both. Keyed by thread.
 */
export interface InlineReplyDraft {
  readonly answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  readonly reactions: Readonly<Record<string, ParagraphReaction>>;
}

const EMPTY: InlineReplyDraft = { answers: {}, reactions: {} };

export const paragraphReactionKey = (messageId: string, paragraphIndex: number) =>
  `${messageId}#${paragraphIndex}`;

interface InFlightReply {
  readonly draft: InlineReplyDraft;
}

interface InlineReplyStore {
  readonly drafts: Readonly<Record<string, InlineReplyDraft>>;
  /** Sent but not yet acknowledged: hidden from the thread, still read by the send. */
  readonly inFlight: Readonly<Record<string, InFlightReply>>;
  /** Questions an accepted send answered, kept hidden until the thread drops them. */
  readonly answeredIds: Readonly<Record<string, readonly string[]>>;
  setAnswer: (key: string, answer: ThreadQuestionAnswer) => void;
  setReaction: (key: string, reaction: ParagraphReaction) => void;
  removeReaction: (key: string, messageId: string, paragraphIndex: number) => void;
  /** Send pressed: the draft leaves the thread at once, but the send can still read it. */
  beginSend: (key: string) => void;
  /** The server accepted the message carrying the draft, so it is gone for good. */
  markSent: (key: string) => void;
  /** The send finished without being accepted: put its draft back as it was. */
  settleSend: (key: string) => void;
}

const update = (
  drafts: Readonly<Record<string, InlineReplyDraft>>,
  key: string,
  change: (draft: InlineReplyDraft) => InlineReplyDraft,
) => ({ drafts: { ...drafts, [key]: change(drafts[key] ?? EMPTY) } });

const merge = (base: InlineReplyDraft, over: InlineReplyDraft): InlineReplyDraft => ({
  answers: { ...base.answers, ...over.answers },
  reactions: { ...base.reactions, ...over.reactions },
});

const without = <T>(record: Readonly<Record<string, T>>, key: string) => {
  const next = { ...record };
  delete next[key];
  return next;
};

const ANSWERED_HIDE_MS = 5_000;

export const useInlineReplyStore = create<InlineReplyStore>()((set) => ({
  drafts: {},
  inFlight: {},
  answeredIds: {},
  setAnswer: (key, answer) =>
    set(({ drafts }) =>
      update(drafts, key, (draft) => ({
        ...draft,
        answers: { ...draft.answers, [answer.questionId]: answer },
      })),
    ),
  setReaction: (key, reaction) =>
    set(({ drafts }) =>
      update(drafts, key, (draft) => ({
        ...draft,
        reactions: {
          ...draft.reactions,
          [paragraphReactionKey(reaction.messageId, reaction.paragraphIndex)]: reaction,
        },
      })),
    ),
  removeReaction: (key, messageId, paragraphIndex) =>
    set(({ drafts }) =>
      update(drafts, key, (draft) => {
        const reactions = { ...draft.reactions };
        delete reactions[paragraphReactionKey(messageId, paragraphIndex)];
        return { ...draft, reactions };
      }),
    ),
  beginSend: (key) =>
    set(({ drafts, inFlight }) => {
      const draft = drafts[key];
      if (!draft || inlineReplyDraftIsEmpty(draft)) return {};
      const previous = inFlight[key]?.draft ?? EMPTY;
      return {
        drafts: without(drafts, key),
        inFlight: { ...inFlight, [key]: { draft: merge(previous, draft) } },
      };
    }),
  markSent: (key) => {
    const ids = Object.keys(useInlineReplyStore.getState().inFlight[key]?.draft.answers ?? {});
    set(({ inFlight, answeredIds }) =>
      inFlight[key]
        ? { inFlight: without(inFlight, key), answeredIds: { ...answeredIds, [key]: ids } }
        : {},
    );
    // The thread's own update removes answered questions moments later.
    setTimeout(() => {
      set(({ answeredIds }) =>
        answeredIds[key] === undefined ? {} : { answeredIds: without(answeredIds, key) },
      );
    }, ANSWERED_HIDE_MS);
  },
  settleSend: (key) =>
    set(({ drafts, inFlight }) => {
      const current = inFlight[key];
      if (!current) return {};
      // Anything entered since Send wins over the restored draft.
      return {
        inFlight: without(inFlight, key),
        drafts: { ...drafts, [key]: merge(current.draft, drafts[key] ?? EMPTY) },
      };
    }),
}));

export function useInlineReplyDraft(key: string | null): InlineReplyDraft {
  return useInlineReplyStore((state) => (key ? (state.drafts[key] ?? EMPTY) : EMPTY));
}

/** What a send carries: the visible draft plus one already taken by a Send still preparing. */
export function readInlineReplyDraft(key: string): InlineReplyDraft {
  const { drafts, inFlight } = useInlineReplyStore.getState();
  const flying = inFlight[key];
  return merge(flying?.draft ?? EMPTY, drafts[key] ?? EMPTY);
}

/** Question ids a Send already carries, hidden from the thread until the send settles. */
export function useInFlightQuestionIds(key: string | null): ReadonlySet<string> {
  const answers = useInlineReplyStore((state) =>
    key ? state.inFlight[key]?.draft.answers : undefined,
  );
  const answered = useInlineReplyStore((state) => (key ? state.answeredIds[key] : undefined));
  return new Set([...Object.keys(answers ?? {}), ...(answered ?? [])]);
}

const inlineReplyDraftIsEmpty = (draft: InlineReplyDraft) =>
  Object.keys(draft.answers).length === 0 && Object.keys(draft.reactions).length === 0;

/**
 * Extra powers the composer lends to the answer fields in the thread (Slub adds predictions,
 * pasted pictures and @/$ menus). Kept per thread, outside React state: they are callbacks.
 */
const fieldExtras = new Map<string, Readonly<Record<string, unknown>>>();
const fieldExtrasListeners = new Set<() => void>();

export function publishInlineFieldExtras(
  key: string,
  extras: Readonly<Record<string, unknown>> | null,
) {
  if (extras === null) fieldExtras.delete(key);
  else fieldExtras.set(key, extras);
  for (const listener of fieldExtrasListeners) listener();
}

export function useInlineFieldExtras(key: string): Readonly<Record<string, unknown>> | undefined {
  return useSyncExternalStore(
    (listener) => {
      fieldExtrasListeners.add(listener);
      return () => fieldExtrasListeners.delete(listener);
    },
    () => fieldExtras.get(key),
  );
}
