import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T } from "gt-react";
import { useState } from "react";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export type DesignCommentFieldProps = {
  /** The field's accessible name: which option the comment is about. */
  label: string;
  /** What was typed before the field was last closed without saving. */
  initial: string;
  /** Called as the text changes, so a cancelled comment can be picked up again. */
  onDraftChange: (text: string) => void;
  /** The thread's inline-reply key, for the composer's extras. */
  replyKey: string | null;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  disabled: boolean;
  /** Keep `text` as a comment on the option; `send` also sends the reply now. Never called empty. */
  onSave: (text: string, options?: { send?: boolean }) => void;
  /** Close without keeping anything. */
  onCancel: () => void;
};

/**
 * The Design Studio comment's text field. Slub swaps this module for its shared comment editor (the
 * same one as selection and paragraph comments); this one is the plain fallback. Enter saves,
 * ⌘/Ctrl+Enter saves and sends, Shift+Enter starts a new line, Escape cancels.
 */
export function DesignCommentField({
  label,
  initial,
  onDraftChange,
  disabled,
  onSave,
  onCancel,
}: DesignCommentFieldProps) {
  const [text, setText] = useState(initial);
  const save = (send: boolean) => {
    if (!disabled && text.trim()) onSave(text, { send });
  };
  return (
    <>
      <Textarea
        aria-label={label}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onDraftChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            save(event.metaKey || event.ctrlKey);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          } else if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
        }}
        autoFocus
        // Opens at the end of a comment picked up again.
        onFocus={(event) => {
          const end = event.currentTarget.value.length;
          event.currentTarget.setSelectionRange(end, end);
        }}
      />
      <div className="flex gap-1">
        <Button size="xs" disabled={disabled || !text.trim()} onClick={() => save(false)}>
          <T>Add comment</T>
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
      </div>
    </>
  );
}
