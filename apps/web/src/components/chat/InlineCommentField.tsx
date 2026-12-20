import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { Input } from "../ui/input";

export type InlineCommentFieldProps = {
  /** The comment already saved for this paragraph, or "". */
  initial: string;
  label?: string;
  messageId?: string;
  /** The thread's inline-reply key, for the composer's extras. */
  replyKey: string;
  readParagraph?: () => string;
  environmentId: EnvironmentId | null;
  projectId: ProjectId | null;
  /** Omit options on blur. Explicit saves return to the composer or send. False keeps the draft open. */
  onSave: (text: string, options?: { send: boolean }) => boolean;
  /** Close without changing the saved comment. */
  onCancel: () => void;
};

/**
 * The paragraph comment's text field. Slub swaps this module for its shared comment editor (the
 * same one as selection comments); this one is the plain fallback.
 */
export function InlineCommentField({ initial, label, onSave, onCancel }: InlineCommentFieldProps) {
  const gt = useGT();
  const [text, setText] = useState(initial);
  const fieldLabel = label ?? gt("Comment on this paragraph");
  return (
    <Input
      autoFocus
      size="sm"
      className="flex-1"
      maxLength={2000}
      value={text}
      placeholder={fieldLabel}
      aria-label={fieldLabel}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onSave(text)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.repeat) {
          event.preventDefault();
          onSave(text, { send: event.metaKey || event.ctrlKey });
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        } else if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
      }}
    />
  );
}
