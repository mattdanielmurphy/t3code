import { useLayoutEffect, useRef, useState } from "react";
import type { ComposerPromptEditorHandle } from "~/components/ComposerPromptEditorTiptap";
import type { DesignCommentFieldProps } from "~/components/chat/DesignCommentField";
import { useInlineFieldExtras } from "~/components/chat/inlineReplyStore";
import { CommentEditorShell, SlubCommentField } from "./CitationComposer";
import type { SlubTextAreaHandle } from "./TextArea";

/**
 * Slub's Design Studio comment: the same editor and frame as a selection or paragraph comment
 * (shared Slub text area, Save and Cancel, dictation). Enter saves and hands the caret to the
 * thread's message box, ⌘/Ctrl+Enter saves and sends, Escape closes and keeps what was typed.
 */
export function DesignCommentField({
  label,
  initial,
  onDraftChange,
  replyKey,
  environmentId,
  projectId,
  disabled,
  onSave,
  onCancel,
}: DesignCommentFieldProps) {
  const [text, setText] = useState(initial);
  const handleRef = useRef<SlubTextAreaHandle>(null);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  // Opens ready to type, at the end of a comment picked up again.
  useLayoutEffect(() => {
    editorRef.current?.focusAtEnd();
  }, []);
  // The composer lends its prediction history to the fields in the thread.
  const extras = useInlineFieldExtras(replyKey ?? "") as
    | { predictionHistory?: () => string; onPasteImages?: (files: File[]) => void }
    | undefined;
  const save = (final: string, send: boolean) => {
    // An empty comment is not a comment: the field stays open.
    if (!disabled && final.trim()) onSave(final, { send });
  };
  return (
    <CommentEditorShell data-studio-comment-editor="true" className="w-full">
      <SlubCommentField
        value={text}
        onChange={(next) => {
          setText(next);
          onDraftChange(next);
        }}
        ariaLabel={label}
        editorTestId="studio-comment-editor"
        environmentId={environmentId}
        projectId={projectId}
        ownerKey={JSON.stringify(["studio-comment", replyKey, label])}
        predictionHistory={extras?.predictionHistory}
        // A comment carries only text; a picture pasted here joins the reply, as in answers.
        onPasteImages={extras?.onPasteImages}
        handleRef={handleRef}
        editorRef={editorRef}
        // Dictation settles first, so the saved comment has every word.
        onSubmit={(send) =>
          handleRef.current
            ? handleRef.current.submitAfterDictation((final) => save(final, send))
            : save(text, send)
        }
        onCancel={onCancel}
      />
    </CommentEditorShell>
  );
}
