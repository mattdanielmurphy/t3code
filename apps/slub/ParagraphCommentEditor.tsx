import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ComposerPromptEditorHandle } from "~/components/ComposerPromptEditorTiptap";
import type { InlineCommentFieldProps } from "~/components/chat/InlineCommentField";
import { useInlineFieldExtras } from "~/components/chat/inlineReplyStore";
import { CommentEditorShell, SlubCommentField } from "./CitationComposer";
import type { SlubTextAreaHandle } from "./TextArea";

/**
 * Slub's paragraph comment: the same editor and frame as a selection comment (shared Slub text
 * area, Save and Cancel, dictation, ⌘/Ctrl+Enter to save and send). The comment still waits beside
 * its paragraph and goes with the next Send. Clicking away keeps what was typed.
 */
export function InlineCommentField({
  initial,
  label,
  messageId,
  replyKey,
  environmentId,
  projectId,
  readParagraph,
  onSave,
  onCancel,
}: InlineCommentFieldProps) {
  const gt = useGT();
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const handleRef = useRef<SlubTextAreaHandle>(null);
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  // Opens ready to type, at the end of an existing comment.
  useLayoutEffect(() => {
    editorRef.current?.focusAtEnd();
  }, []);
  const finish = (action: () => boolean | void) => {
    if (done.current) return;
    done.current = true;
    if (action() === false) done.current = false;
  };
  const save = (value: string, options?: { send: boolean }) => {
    if (value.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH) return;
    finish(() => onSave(value, options));
  };
  // The composer lends its prediction history to the fields in the thread.
  const extras = useInlineFieldExtras(replyKey) as
    | { predictionHistory?: () => string; onPasteImages?: (files: File[]) => void }
    | undefined;
  return (
    <CommentEditorShell
      data-paragraph-comment-editor="true"
      // Leaving the editor (not for its own buttons or menus) keeps the comment, as before.
      className="w-full"
    >
      <div
        className="contents"
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.parentElement?.contains(next)) return;
          if (next instanceof Element && next.closest("[data-slub-answer-menu]")) return;
          save(text);
        }}
      >
        <SlubCommentField
          value={text}
          onChange={setText}
          ariaLabel={label ?? gt("Comment on this paragraph")}
          editorTestId="paragraph-comment-editor"
          environmentId={environmentId ?? EnvironmentId.make("local")}
          projectId={projectId}
          dictationFocus={() => [readParagraph?.() ?? ""]}
          ownerKey={JSON.stringify(
            messageId ? ["message-comment", replyKey, messageId] : ["paragraph-comment", replyKey],
          )}
          predictionHistory={extras?.predictionHistory}
          // A comment carries only text; a picture pasted here joins the reply, as in answers.
          onPasteImages={extras?.onPasteImages}
          handleRef={handleRef}
          editorRef={editorRef}
          // Dictation settles first, so the saved comment has every word.
          onSubmit={(send) =>
            handleRef.current
              ? handleRef.current.submitAfterDictation((final) => save(final, { send }))
              : save(text, { send })
          }
          onCancel={() => finish(onCancel)}
        />
      </div>
    </CommentEditorShell>
  );
}
