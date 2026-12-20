import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { Input } from "../ui/input";

export type InlineCommentFieldProps = {
  /** The comment already saved for this paragraph, or "". */
  initial: string;
  /** The thread's inline-reply key, for the composer's extras. */
  replyKey: string;
  readParagraph?: () => string;
  environmentId: EnvironmentId | null;
  projectId: ProjectId | null;
  /** Keep `text` as the paragraph's comment ("" removes it); `send` also sends the reply now. */
  onSave: (text: string, options?: { send?: boolean }) => void;
  /** Close without changing the saved comment. */
  onCancel: () => void;
};

/**
 * The paragraph comment's text field. Slub swaps this module for its shared comment editor (the
 * same one as selection comments); this one is the plain fallback.
 */
export function InlineCommentField({ initial, onSave, onCancel }: InlineCommentFieldProps) {
  const gt = useGT();
  const [text, setText] = useState(initial);
  return (
    <Input
      autoFocus
      size="sm"
      className="flex-1"
      maxLength={2000}
      value={text}
      placeholder={gt("Comment on this paragraph")}
      aria-label={gt("Comment on this paragraph")}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => onSave(text)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          onSave(text);
        } else if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        } else if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
      }}
    />
  );
}
