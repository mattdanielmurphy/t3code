import { questionHasAnswer, type ThreadQuestion } from "@t3tools/contracts";
import {
  anchorQuestions,
  paragraphExcerpt,
  splitParagraphs,
  type AnchorableMessage,
  type AnchoredQuestions,
  type ParagraphReaction,
  type ParagraphReactionKind,
} from "@t3tools/client-runtime/inline-replies";
import { useGT } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useState,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import {
  getInlineReplyDraft,
  isInlineReplyHeld,
  removeParagraphReaction,
  setInlineQuestionAnswer,
  setParagraphReaction,
  setQuestionBlockVisible,
  useInlineReplyDraft,
} from "../../state/inline-reply-drafts";
import { ThreadMediaVisibleContext } from "./ThreadMarkdownVideo";
import { ThreadQuestionsCard } from "./ThreadQuestionsCard";

/** What the thread screen hands the feed so agent messages can carry questions and reactions. */
export interface InlineRepliesValue {
  readonly renderComment?: (input: {
    reaction: ParagraphReaction;
    label: string;
    disabled: boolean;
    onChange: (text: string) => void;
    onFocusChange: (focused: boolean) => void;
  }) => ReactNode;
  readonly threadKey: string;
  readonly questions: readonly ThreadQuestion[];
  /** False for viewers, a disconnected thread or while a queued message is being edited. */
  readonly canReply: boolean;
  readonly renderQuestions: (questions: readonly ThreadQuestion[]) => ReactNode;
  readonly onInputFocusChange: (focused: boolean) => void;
}

type FeedEntryLike =
  | { readonly type: "message"; readonly message: AnchorableMessage }
  | { readonly type: Exclude<string, "message"> };

/** Anchoring that returns the same result while the feed's messages and questions are unchanged. */
export function createQuestionAnchoring() {
  let last: {
    readonly key: string;
    readonly questions: readonly ThreadQuestion[];
    readonly result: AnchoredQuestions;
  } | null = null;
  return (
    entries: readonly FeedEntryLike[],
    questions: readonly ThreadQuestion[] | undefined,
  ): AnchoredQuestions | null => {
    if (!questions?.length) return null;
    const messages: AnchorableMessage[] = [];
    for (const entry of entries) {
      if (entry.type === "message" && "message" in entry) messages.push(entry.message);
    }
    const key = messages
      .map((message) => `${message.id}\u0000${message.role}\u0000${message.runId ?? ""}`)
      .join("\n");
    if (last?.key === key && last.questions === questions) return last.result;
    last = { key, questions, result: anchorQuestions(messages, questions) };
    return last.result;
  };
}

/** Places the open questions in the messages the feed shows; questions with no home trail it. */
export function useAnchoredFeedQuestions(
  entries: readonly FeedEntryLike[],
  questions: readonly ThreadQuestion[] | undefined,
): AnchoredQuestions | null {
  const [anchor] = useState(createQuestionAnchoring);
  return anchor(entries, questions);
}

// Which message's paragraph picker is open, per thread; one at a time.
const reactingByThread = new Map<string, string>();
const reactingListeners = new Set<() => void>();
function setReactingMessage(threadKey: string, messageId: string | null) {
  if (messageId === null) reactingByThread.delete(threadKey);
  else reactingByThread.set(threadKey, messageId);
  for (const listener of reactingListeners) listener();
}
function useReactingMessage(threadKey: string | undefined): string | null {
  return useSyncExternalStore(
    (listener) => {
      reactingListeners.add(listener);
      return () => {
        reactingListeners.delete(listener);
      };
    },
    () => (threadKey ? (reactingByThread.get(threadKey) ?? null) : null),
  );
}

const REACTION_KINDS: readonly ParagraphReactionKind[] = ["comment", "down", "why"];

function reactionChoiceLabel(kind: ParagraphReactionKind, gt: ReturnType<typeof useGT>): string {
  switch (kind) {
    case "down":
      return gt("👎 Disagree");
    case "why":
      return gt("Why?");
    case "comment":
      return gt("Comment");
  }
}

/** The meta-row button that opens the paragraph picker under an agent message. */
export function InlineReactButton(props: {
  readonly inline: InlineRepliesValue | undefined;
  readonly messageId: string;
  readonly text: string;
  readonly tintColor: ColorValue;
}) {
  const gt = useGT();
  const { inline } = props;
  const reacting = useReactingMessage(inline?.threadKey);
  if (!inline?.canReply || splitParagraphs(props.text).length === 0) return null;
  const open = reacting === props.messageId;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={open ? gt("Close reactions") : gt("React to a paragraph")}
      accessibilityState={{ expanded: open }}
      hitSlop={6}
      className={cn(
        "h-7 flex-row items-center gap-1 rounded-full px-2 active:opacity-60",
        open && "bg-primary/10",
      )}
      onPress={() => setReactingMessage(inline.threadKey, open ? null : props.messageId)}
    >
      <SymbolView name="face.smiling" size={13} tintColor={props.tintColor} />
      <Text className="font-t3-medium text-xs text-foreground-secondary">{gt("React")}</Text>
    </Pressable>
  );
}

/**
 * What you add inside an agent message before sending: your pending reactions (while the picker
 * is closed) and the questions this message asked.
 */
export function AssistantInlineReplies(props: {
  readonly inline: InlineRepliesValue | undefined;
  readonly messageId: string;
  readonly questions: readonly ThreadQuestion[] | undefined;
}) {
  const { inline, questions } = props;
  const reacting = useReactingMessage(inline?.threadKey);
  if (!inline) return null;
  return (
    <>
      {reacting === props.messageId ? null : (
        <PendingReactionChips inline={inline} messageId={props.messageId} />
      )}
      {questions?.length ? (
        <QuestionBlock inline={inline} blockId={props.messageId} questions={questions} />
      ) : null}
    </>
  );
}

/** The paragraph picker, right under the React button that opened it. */
export function AssistantReactionPicker(props: {
  readonly inline: InlineRepliesValue | undefined;
  readonly messageId: string;
  readonly text: string;
}) {
  const { inline } = props;
  const reacting = useReactingMessage(inline?.threadKey);
  if (!inline || reacting !== props.messageId) return null;
  return (
    <ParagraphPicker
      inline={inline}
      messageId={props.messageId}
      text={props.text}
      onDone={() => setReactingMessage(inline.threadKey, null)}
    />
  );
}

/** Questions whose asking message is not in the feed yet; shown after the newest message. */
export function TrailingInlineQuestions(props: {
  readonly inline: InlineRepliesValue | undefined;
  readonly questions: readonly ThreadQuestion[] | undefined;
}) {
  const { inline } = props;
  if (!inline || !props.questions?.length) return null;
  return <View className="px-1">{inline.renderQuestions(props.questions)}</View>;
}

/** One group of a message's questions, drawn right under the paragraph they're about. */
export function InlineQuestionGroup(props: {
  readonly inline: InlineRepliesValue | undefined;
  readonly blockId: string;
  readonly questions: readonly ThreadQuestion[];
}) {
  const { inline } = props;
  if (!inline || props.questions.length === 0) return null;
  return (
    <View className="my-2">
      <QuestionBlock inline={inline} blockId={props.blockId} questions={props.questions} />
    </View>
  );
}

function QuestionBlock(props: {
  readonly inline: InlineRepliesValue;
  readonly blockId: string;
  readonly questions: readonly ThreadQuestion[];
}) {
  const visible = use(ThreadMediaVisibleContext);
  const { threadKey } = props.inline;
  const { blockId } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports whether this question block's row is on screen, for the composer's "questions open" pill
  useEffect(() => {
    setQuestionBlockVisible(threadKey, blockId, visible);
    return () => setQuestionBlockVisible(threadKey, blockId, false);
  }, [threadKey, blockId, visible]);
  return <>{props.inline.renderQuestions(props.questions)}</>;
}

function reactionLabel(reaction: ParagraphReaction, gt: ReturnType<typeof useGT>): string {
  if (reaction.kind !== "comment") return reactionChoiceLabel(reaction.kind, gt);
  return reaction.comment.trim() ? `💬 ${reaction.comment.trim()}` : gt("💬 Comment");
}

function PendingReactionChips(props: {
  readonly inline: InlineRepliesValue;
  readonly messageId: string;
}) {
  const gt = useGT();
  const draft = useInlineReplyDraft(props.inline.threadKey);
  const reactions = draft.reactions.filter((reaction) => reaction.messageId === props.messageId);
  if (reactions.length === 0) return null;
  return (
    <View className="mt-2 gap-1.5">
      {reactions.map((reaction) => (
        <Pressable
          key={reaction.paragraphIndex}
          accessibilityRole="button"
          accessibilityLabel={gt("Remove reaction {reaction} on: {paragraph}", {
            reaction: reactionLabel(reaction, gt),
            paragraph: paragraphExcerpt(reaction.paragraph),
          })}
          disabled={!props.inline.canReply}
          className="flex-row items-center gap-2 self-start rounded-full border border-border bg-primary/5 py-1 pl-3 pr-2 active:opacity-60"
          onPress={() => removeParagraphReaction(props.inline.threadKey, reaction)}
        >
          <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
            {reactionLabel(reaction, gt)}
          </Text>
          <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
            {paragraphExcerpt(reaction.paragraph)}
          </Text>
          <SymbolView name="xmark" size={11} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ))}
    </View>
  );
}

function ParagraphPicker(props: {
  readonly inline: InlineRepliesValue;
  readonly messageId: string;
  readonly text: string;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const draft = useInlineReplyDraft(props.inline.threadKey);
  const paragraphs = splitParagraphs(props.text);
  const { onInputFocusChange } = props.inline;
  const focusedRef = useRef(false);
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) onInputFocusChange(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases native keyboard ownership when the picker closes with a comment field focused
  useEffect(() => () => releaseFocus(), []);
  const disabled = !props.inline.canReply;
  return (
    <View className="mt-3 gap-4 border-l-2 border-primary/40 pl-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="shrink text-xs text-foreground-secondary">
          {gt("Tap a reaction under any paragraph. It goes with your next Send.")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Done reacting")}
          hitSlop={8}
          className="rounded-full px-2.5 py-1 active:opacity-60"
          onPress={props.onDone}
        >
          <Text className="font-t3-bold text-sm text-primary">{gt("Done")}</Text>
        </Pressable>
      </View>
      {paragraphs
        .map((paragraph, paragraphIndex) => ({
          paragraph,
          paragraphIndex,
          // Paragraphs of one message can repeat, so their place is part of the key.
          key: `${paragraphIndex}`,
        }))
        // oxlint-disable-next-line react/refs -- renderComment forwards onFocusChange to the editor. Only focus and blur events write focusedRef.
        .map(({ paragraph, paragraphIndex, key }) => {
          const current = draft.reactions.find(
            (reaction) =>
              reaction.messageId === props.messageId && reaction.paragraphIndex === paragraphIndex,
          );
          const excerpt = paragraphExcerpt(paragraph);
          return (
            <View key={key} className="gap-2">
              <Text className="text-sm leading-5 text-foreground-secondary" numberOfLines={3}>
                {excerpt}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {REACTION_KINDS.map((kind) => {
                  const selected = current?.kind === kind;
                  const label = reactionChoiceLabel(kind, gt);
                  return (
                    <Pressable
                      key={kind}
                      accessibilityRole="radio"
                      accessibilityLabel={gt("{reaction} on: {paragraph}", {
                        reaction: label,
                        paragraph: excerpt,
                      })}
                      accessibilityState={{ checked: selected, disabled }}
                      disabled={disabled}
                      className={cn(
                        "min-h-8 items-center justify-center rounded-full border px-3 active:opacity-60",
                        selected ? "border-primary bg-primary/10" : "border-border bg-input",
                      )}
                      onPress={() => {
                        if (selected) {
                          removeParagraphReaction(props.inline.threadKey, {
                            messageId: props.messageId,
                            paragraphIndex,
                          });
                          return;
                        }
                        setParagraphReaction(props.inline.threadKey, {
                          messageId: props.messageId,
                          paragraphIndex,
                          paragraph,
                          kind,
                          comment: "",
                        });
                      }}
                    >
                      <Text className="font-t3-medium text-sm text-foreground">{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {current?.kind === "comment" && props.inline.renderComment ? (
                props.inline.renderComment({
                  reaction: current,
                  label: gt("Comment on: {paragraph}", { paragraph: excerpt }),
                  disabled,
                  onFocusChange: (focused) => {
                    focusedRef.current = focused;
                    onInputFocusChange(focused);
                  },
                  onChange: (comment) => {
                    // A late dictation commit must never restore a dismissed or sent reaction.
                    if (getInlineReplyDraft(props.inline.threadKey).reactions.includes(current))
                      setParagraphReaction(props.inline.threadKey, { ...current, comment });
                  },
                })
              ) : current?.kind === "comment" ? (
                <AppTextInput
                  accessibilityLabel={gt("Comment on: {paragraph}", { paragraph: excerpt })}
                  placeholder={gt("Your comment")}
                  value={current.comment}
                  maxLength={4000}
                  multiline
                  editable={!disabled}
                  onFocus={() => {
                    focusedRef.current = true;
                    onInputFocusChange(true);
                  }}
                  onBlur={() => {
                    focusedRef.current = false;
                    onInputFocusChange(false);
                  }}
                  onChangeText={(comment) =>
                    setParagraphReaction(props.inline.threadKey, { ...current, comment })
                  }
                />
              ) : null}
            </View>
          );
        })}
    </View>
  );
}

/**
 * A message's questions with your pending answers, read from the thread's pending reply. Extra
 * props go straight to the question list.
 */
export function ConnectedThreadQuestions(
  props: Omit<ComponentProps<typeof ThreadQuestionsCard>, "answers" | "held" | "onChange"> & {
    /** The thread whose pending reply holds the answers. */
    readonly draftKey: string;
    /** Every open question in the thread; a held send applies to the whole set. */
    readonly openQuestions: readonly ThreadQuestion[];
  },
) {
  const { draftKey, openQuestions, ...rest } = props;
  const draft = useInlineReplyDraft(draftKey);
  return (
    <ThreadQuestionsCard
      {...rest}
      answers={draft.answers}
      // The hold note only matters while one of these questions still waits for you.
      held={
        isInlineReplyHeld(draft, openQuestions) &&
        rest.questions.some((question) => !questionHasAnswer(draft.answers[question.id]))
      }
      onChange={(answer) => setInlineQuestionAnswer(draftKey, answer)}
    />
  );
}

/**
 * Floats above the composer while every open question is scrolled out of view; tapping it scrolls
 * to the first one still waiting. It sits outside the composer's layout so the feed doesn't move.
 */
export function OpenQuestionsPill(props: { readonly count: number; readonly onPress: () => void }) {
  const gt = useGT();
  const label =
    props.count === 1
      ? gt("1 question open")
      : gt("{count} questions open", { count: props.count });
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 items-center"
      // Clears the scroll-to-end button, which shows whenever the questions are out of view.
      style={{ bottom: "100%", paddingBottom: 64 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("{label}. Scroll to the questions.", { label })}
        accessibilityHint={gt("Answer them inside the agent's message.")}
        className="flex-row items-center gap-1.5 rounded-full border border-primary/40 bg-card px-3.5 py-1.5 active:opacity-70"
        onPress={props.onPress}
      >
        <Text className="font-t3-bold text-sm text-primary">{label}</Text>
        <SymbolView name="arrow.down" size={12} tintColorClassName="accent-primary" />
      </Pressable>
    </View>
  );
}
