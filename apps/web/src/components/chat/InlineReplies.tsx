import {
  type EnvironmentId,
  type ProjectId,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import type {
  ParagraphReaction,
  ParagraphReactionKind,
} from "@t3tools/client-runtime/inline-replies";
import { useGT } from "gt-react";
import { HelpCircleIcon, MessageSquarePlusIcon, ThumbsDownIcon, XIcon } from "lucide-react";
import {
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { cn } from "~/lib/utils";
import { observeResize } from "~/lib/observeResize";
import { Button } from "../ui/button";
import { MESSAGE_ACTION_TOOLBAR_CLASS } from "./actionToolbar";
import { InlineCommentField } from "./InlineCommentField";
import { focusThreadComposer, threadComposerForm } from "./threadComposerFocus";
import { TimelineRowCtx, type TimelineRowSharedState } from "./timelineRowContext";
import { QuestionFieldset } from "./ComposerQuestions";
import {
  paragraphReactionKey,
  useInFlightQuestionIds,
  useInlineFieldExtras,
  useInlineReplyDraft,
  useInlineReplyStore,
} from "./inlineReplyStore";

const emptyAnswer = (question: ThreadQuestion): ThreadQuestionAnswer => ({
  questionId: question.id,
  selections: [],
  text: "",
  skipped: false,
});

/**
 * The agent's open questions, drawn inside the message that asked them. Answers wait here until
 * the next Send, which carries them together with anything typed in the composer.
 */
export function InlineQuestions({
  questions,
  replyKey,
  environmentId,
  projectId,
  disabled,
  showHint = true,
}: {
  questions: readonly ThreadQuestion[];
  replyKey: string;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  disabled: boolean;
  /** Only the message's last group of questions explains when answers go. */
  showHint?: boolean;
}) {
  const gt = useGT();
  const draft = useInlineReplyDraft(replyKey);
  const sending = useInFlightQuestionIds(replyKey);
  const extras = useInlineFieldExtras(replyKey) as
    | Partial<ComponentProps<typeof QuestionFieldset>>
    | undefined;
  const shown = questions.filter((question) => !sending.has(question.id));
  if (shown.length === 0) return null;
  const onChange = (answer: ThreadQuestionAnswer) =>
    useInlineReplyStore.getState().setAnswer(replyKey, answer);
  return (
    <div
      role="group"
      aria-label={gt("Questions for you")}
      data-inline-questions
      className="my-3 space-y-4 border-s-2 border-primary/50 ps-3"
    >
      {shown.map((question) => (
        <QuestionFieldset
          key={question.id}
          question={question}
          answer={draft.answers[question.id] ?? emptyAnswer(question)}
          disabled={disabled}
          onSendAnswer={undefined}
          sendAnswerDisabled={undefined}
          // The composer lends its send arrow (and, in Slub, predictions and menus).
          environmentId={environmentId}
          projectId={projectId}
          {...extras}
          onChange={onChange}
        />
      ))}
      {showHint ? (
        <p className="text-xs text-muted-foreground">
          {gt("Your answers go with your next message. Press Send when you're ready.")}
        </p>
      ) : null}
    </div>
  );
}

const BLOCK_SELECTOR = "p, li, pre, blockquote, table, h1, h2, h3, h4, h5, h6";

/** The outermost paragraph-like block of an agent message that contains `target`. */
function blockFor(root: HTMLElement, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element) || !root.contains(target)) return null;
  // Controls inside the message (copy buttons, inline cards) are not reactable text.
  if (target.closest("button, input, textarea, [contenteditable='true'], [data-inline-questions]"))
    return null;
  let found: HTMLElement | null = null;
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    if (node.matches(BLOCK_SELECTOR) && node instanceof HTMLElement) found = node;
  }
  return found;
}

function isOutermostBlock(root: HTMLElement, element: HTMLElement) {
  for (let node = element.parentElement; node && node !== root; node = node.parentElement) {
    if (node.matches(BLOCK_SELECTOR) || node.hasAttribute("data-inline-questions")) return false;
  }
  return true;
}

/** The message's reactable blocks in reading order; a reaction names one by its index. */
function blocksOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)].filter((element) =>
    isOutermostBlock(root, element),
  );
}

// Positioned copy buttons can insert line breaks into innerText in the middle of a
// sentence. For prose with those controls, quote only the inline content.
function paragraphText(block: HTMLElement | undefined): string {
  if (!block) return "";
  if (!block.matches("p") || !block.querySelector('[data-markdown-copy=""]'))
    return block.innerText;
  const copy = block.cloneNode(true) as HTMLElement;
  for (const action of copy.querySelectorAll('[data-markdown-copy=""]')) action.remove();
  for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
  return copy.textContent;
}

interface Placement {
  readonly top: number;
  readonly height: number;
}

function placementOf(root: HTMLElement, element: HTMLElement): Placement {
  const rootRect = root.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  return { top: rect.top - rootRect.top, height: rect.height };
}

const REACTIONS: readonly {
  kind: Exclude<ParagraphReactionKind, "comment">;
  icon: ReactNode;
}[] = [
  { kind: "down", icon: <ThumbsDownIcon /> },
  { kind: "why", icon: <HelpCircleIcon /> },
];

/** Keep the actions beside the paragraph as the pointer travels from text to button. */
export function ParagraphReactions({
  messageId,
  replyKey,
  disabled,
  children,
}: {
  messageId: string;
  replyKey: string | null;
  disabled: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<{
    block: HTMLElement;
    index: number;
    placement: Placement;
  } | null>(null);
  const [commenting, setCommenting] = useState<number | null>(null);
  const [commentHeight, setCommentHeight] = useState(36);
  const [selecting, setSelecting] = useState(false);
  const row = use(TimelineRowCtx) as TimelineRowSharedState | null;
  const draft = useInlineReplyDraft(replyKey);
  const mine = Object.values(draft.reactions).filter(
    (reaction) => reaction.messageId === messageId,
  );
  const [placements, setPlacements] = useState<ReadonlyMap<number, Placement>>(new Map());
  const reactedKey = mine
    .map((reaction) => reaction.paragraphIndex)
    .concat(commenting ?? [])
    .join(",");

  // Reacted paragraphs keep a marker beside them; re-measure as the message reflows.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures rendered paragraph positions so markers sit beside them
  useLayoutEffect(() => {
    const root = rootRef.current;
    const commentingIndex = commenting;
    if (!root) return;
    if (reactedKey === "") {
      for (const block of root.querySelectorAll<HTMLElement>("[data-paragraph-reacted]")) {
        delete block.dataset.paragraphReacted;
        block.style.removeProperty("padding-bottom");
      }
      return;
    }
    const measure = () => {
      const blocks = blocksOf(root);
      const indices = reactedKey.split(",").map(Number);
      for (const [index, block] of blocks.entries()) {
        if (index === commentingIndex) block.dataset.paragraphReacted = "comment";
        else if (indices.includes(index)) block.dataset.paragraphReacted = "";
        else delete block.dataset.paragraphReacted;
        // The paragraph being commented on makes exactly as much room as its editor needs.
        if (index === commentingIndex) block.style.paddingBottom = `${commentHeight + 8}px`;
        else block.style.removeProperty("padding-bottom");
      }
      setPlacements(
        new Map(
          indices.flatMap((index) => {
            const block = blocks[index];
            return block ? [[index, placementOf(root, block)] as const] : [];
          }),
        ),
      );
    };
    // The first callback arrives before paint; marking a paragraph resizes the message again.
    return observeResize(root, measure);
  }, [reactedKey, commenting, commentHeight]);

  // Selected text gets its own toolbar with Comment; this one steps aside so only one shows.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows document selectionchange to hide the paragraph toolbar while text inside this message is selected
  useEffect(() => {
    const update = () => {
      const root = rootRef.current;
      const selection = window.getSelection();
      setSelecting(
        Boolean(
          root &&
          selection &&
          !selection.isCollapsed &&
          selection.rangeCount > 0 &&
          selection.getRangeAt(0).intersectsNode(root) &&
          selection.toString().trim(),
        ),
      );
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- realign with the measured paragraph after a split pane or content resize
  useLayoutEffect(() => {
    const root = rootRef.current;
    const block = hovered?.block;
    if (!root || !block) return;
    return observeResize(root, () => {
      const placement = placementOf(root, block);
      setHovered((active) => {
        if (active?.block !== block) return active;
        if (!root.contains(block)) return null;
        return active.placement.top === placement.top &&
          active.placement.height === placement.height
          ? active
          : { ...active, placement };
      });
    });
  }, [hovered?.block]);

  // Reserve the same gutter while streaming so finishing a message never rewraps it.
  const gutter = "relative pointer-fine:pe-10";
  if (!replyKey) return <div className={gutter}>{children}</div>;

  const react = (index: number, kind: ParagraphReactionKind, comment = "") => {
    const root = rootRef.current;
    const block = root ? blocksOf(root)[index] : undefined;
    if (!block) return false;
    const reaction: ParagraphReaction = {
      messageId,
      paragraphIndex: index,
      paragraph: paragraphText(block),
      kind,
      comment,
    };
    useInlineReplyStore.getState().setReaction(replyKey, reaction);
    return true;
  };
  const remove = (index: number) =>
    useInlineReplyStore.getState().removeReaction(replyKey, messageId, index);

  const onPointerMove = (event: React.PointerEvent) => {
    const root = rootRef.current;
    if (!root || disabled || event.pointerType === "touch") return;
    const block = blockFor(root, event.target);
    if (!block || block === hovered?.block) return;
    const index = blocksOf(root).indexOf(block);
    if (index >= 0) setHovered({ block, index, placement: placementOf(root, block) });
  };

  const current = (index: number) =>
    draft.reactions[paragraphReactionKey(messageId, index)] ?? null;

  return (
    <div
      ref={rootRef}
      className={cn(
        gutter,
        // A reacted paragraph makes room under itself for its reaction, like a reply.
        "[&_[data-paragraph-reacted]]:rounded-sm [&_[data-paragraph-reacted]]:bg-primary/6 [&_[data-paragraph-reacted]]:pb-7",
      )}
      data-paragraph-reactions
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHovered(null)}
    >
      {children}
      {hovered && !disabled && commenting === null && !selecting ? (
        <div className="absolute end-0 z-10" style={hovered.placement}>
          <div
            role="toolbar"
            aria-orientation="vertical"
            aria-label={gt("React to this paragraph")}
            className={cn(MESSAGE_ACTION_TOOLBAR_CLASS, "sticky top-1 flex-col")}
          >
            <Button
              size="icon-xs"
              title={gt("Comment on this paragraph")}
              variant={current(hovered.index)?.kind === "comment" ? "secondary" : "ghost"}
              aria-label={gt("Comment on this paragraph")}
              onClick={() => setCommenting(hovered.index)}
            >
              <MessageSquarePlusIcon />
            </Button>
            {REACTIONS.map(({ kind, icon }) => {
              const active = current(hovered.index)?.kind === kind;
              const label = kind === "down" ? gt("Disagree") : gt("Ask why");
              return (
                <Button
                  key={kind}
                  size="icon-xs"
                  variant={active ? "secondary" : "ghost"}
                  aria-label={label}
                  title={label}
                  aria-pressed={active}
                  onClick={() => (active ? remove(hovered.index) : react(hovered.index, kind))}
                >
                  {icon}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}
      {mine.map((reaction) => {
        const placement = placements.get(reaction.paragraphIndex);
        if (!placement || commenting === reaction.paragraphIndex) return null;
        return (
          <ReactionMarker
            key={reaction.paragraphIndex}
            reaction={reaction}
            placement={placement}
            onEdit={() => setCommenting(reaction.paragraphIndex)}
            onRemove={() => remove(reaction.paragraphIndex)}
          />
        );
      })}
      {commenting !== null && placements.get(commenting) ? (
        <CommentField
          placement={placements.get(commenting)!}
          height={commentHeight}
          onHeightChange={setCommentHeight}
        >
          <InlineCommentField
            initial={current(commenting)?.kind === "comment" ? current(commenting)!.comment : ""}
            readParagraph={() =>
              rootRef.current ? paragraphText(blocksOf(rootRef.current)[commenting]) : ""
            }
            replyKey={replyKey}
            environmentId={row?.activeThreadEnvironmentId ?? null}
            projectId={row?.inlineQuestionProjectId ?? null}
            onSave={(text, options) => {
              if (text.trim()) {
                if (!react(commenting, "comment", text)) return false;
              } else if (current(commenting)?.kind === "comment") {
                remove(commenting);
              } else if (options) {
                return false;
              }
              setCommenting(null);
              // Blur saves without stealing focus from the click that closed the editor.
              const from = rootRef.current;
              if (options && from) {
                requestAnimationFrame(() => {
                  if (!from.isConnected) return;
                  if (options.send) threadComposerForm(from)?.requestSubmit();
                  else focusThreadComposer(from);
                });
              }
              return true;
            }}
            onCancel={() => setCommenting(null)}
          />
        </CommentField>
      ) : null}
    </div>
  );
}

function ReactionMarker({
  reaction,
  placement,
  onEdit,
  onRemove,
}: {
  reaction: ParagraphReaction;
  placement: Placement;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const label =
    reaction.kind === "down"
      ? gt("👎 Disagree")
      : reaction.kind === "why"
        ? gt("Why?")
        : reaction.comment;
  return (
    <div
      data-paragraph-reaction={reaction.kind}
      className="absolute start-1 z-[5] flex max-w-[calc(100%-0.5rem)] items-center gap-0.5 rounded-full border bg-background ps-2 pe-0.5 text-xs text-foreground"
      style={{ top: placement.top + placement.height - 24 }}
    >
      <button
        type="button"
        className="min-w-0 truncate py-0.5"
        aria-label={gt("Your reaction: {reaction}. Edit", { reaction: label })}
        onClick={reaction.kind === "comment" ? onEdit : undefined}
      >
        {reaction.kind === "comment" ? `💬 ${label}` : label}
      </button>
      <Button
        size="icon-tiny"
        variant="ghost"
        aria-label={gt("Remove reaction")}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </div>
  );
}

/** Holds the comment editor in the room its paragraph makes under itself, and reports its height. */
function CommentField({
  placement,
  height,
  onHeightChange,
  children,
}: {
  placement: Placement;
  height: number;
  onHeightChange: (height: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the editor so its paragraph makes exactly that much room
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeResize(element, () => onHeightChange(Math.ceil(element.offsetHeight)));
  }, [onHeightChange]);
  return (
    <div
      ref={ref}
      data-paragraph-comment-field
      className="absolute inset-x-1 z-10 flex flex-col"
      style={{ top: placement.top + placement.height - height - 4 }}
    >
      {children}
    </div>
  );
}
