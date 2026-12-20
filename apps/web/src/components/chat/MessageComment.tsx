import { WHOLE_MESSAGE_REACTION_INDEX } from "@t3tools/client-runtime/inline-replies";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon, XIcon } from "lucide-react";
import { use, useRef, useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { InlineCommentField } from "./InlineCommentField";
import { paragraphReactionKey, useInlineReplyStore } from "./inlineReplyStore";
import { focusThreadComposer, threadComposerForm } from "./threadComposerFocus";
import { TimelineRowCtx } from "./timelineRowContext";

export function MessageComment({
  messageId,
  text,
  alignEnd = false,
  children,
}: {
  messageId: string;
  text: string;
  alignEnd?: boolean;
  children: (action: ReactNode) => ReactNode;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const replyKey = ctx.canOperateThread ? ctx.inlineReplyKey : null;
  const reactionKey = paragraphReactionKey(messageId, WHOLE_MESSAGE_REACTION_INDEX);
  const current = useInlineReplyStore((state) =>
    replyKey ? state.drafts[replyKey]?.reactions[reactionKey] : undefined,
  );
  if (!replyKey) return children(null);

  const label = gt("Comment on this message");
  const remove = () =>
    useInlineReplyStore
      .getState()
      .removeReaction(replyKey, messageId, WHOLE_MESSAGE_REACTION_INDEX);

  return (
    <>
      {children(
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              aria-label={label}
              aria-expanded={editing}
              onClick={() => setEditing(true)}
            />
          }
          label={label}
        >
          <MessageSquarePlusIcon />
        </SharedTooltipTrigger>,
      )}
      {editing ? (
        <div
          ref={editor}
          className={alignEnd ? "my-1 ms-auto flex w-4/5 max-w-lg" : "my-1 flex w-full max-w-lg"}
        >
          <InlineCommentField
            initial={current?.comment ?? ""}
            label={label}
            messageId={messageId}
            readParagraph={() => text}
            replyKey={replyKey}
            environmentId={ctx.activeThreadEnvironmentId}
            projectId={ctx.inlineQuestionProjectId}
            onSave={(comment, options) => {
              if (comment.trim()) {
                useInlineReplyStore.getState().setReaction(replyKey, {
                  messageId,
                  paragraphIndex: WHOLE_MESSAGE_REACTION_INDEX,
                  paragraph: text,
                  kind: "comment",
                  comment,
                });
              } else if (!current && options?.send) {
                return false;
              } else if (current) {
                remove();
              }
              const composer = editor.current && threadComposerForm(editor.current);
              setEditing(false);
              if (options && composer) {
                requestAnimationFrame(() => {
                  if (!composer.isConnected) return;
                  if (options.send) composer.requestSubmit();
                  else focusThreadComposer(composer);
                });
              }
              return true;
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : current ? (
        <div
          className={
            alignEnd
              ? "my-1 ms-auto flex max-w-[80%] items-center justify-end gap-1"
              : "my-1 flex max-w-[80%] items-center gap-1"
          }
        >
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label={gt("Edit pending comment")}
            onClick={() => setEditing(true)}
          >
            <MessageSquarePlusIcon />
            <span className="truncate">{current.comment}</span>
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Remove pending comment")}
            onClick={remove}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </>
  );
}
