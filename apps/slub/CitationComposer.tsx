import {
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type AssistantCitation,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import {
  use,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import type { ComposerPromptEditorHandle } from "~/components/ComposerPromptEditorTiptap";
import { ComposerContextActionsContext } from "~/components/composerContextActions";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { Button } from "~/components/ui/button";
import { SlubTextArea, type SlubTextAreaHandle } from "./TextArea";

export type AssistantCitationCommentDictation = {
  finish: (settle: (comment: string) => void) => boolean;
};

export function AssistantCitationCommentEditor({
  citation,
  inputRef,
  onSubmit,
  onSubmitAndSend,
  onCancel,
  onDraftChange,
  onVoiceSetupOpenChange,
  dictationRef,
}: {
  citation: AssistantCitation;
  inputRef: RefObject<ComposerPromptEditorHandle | null>;
  onSubmit: (comment: string, images: File[]) => boolean;
  onSubmitAndSend?: (comment: string, images: File[]) => boolean;
  onCancel: () => void;
  onDraftChange: (comment: string, images: File[]) => void;
  onVoiceSetupOpenChange: (open: boolean) => void;
  dictationRef: Ref<AssistantCitationCommentDictation>;
}) {
  const gt = useGT();
  const { environmentId, projectId } = use(ComposerContextActionsContext);
  const [text, setText] = useState(() => citation.comment ?? "");
  const fieldRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SlubTextAreaHandle>(null);
  useLayoutEffect(() => {
    inputRef.current?.focusAtEnd();
    const field = fieldRef.current?.querySelector<HTMLElement>(
      '[data-testid="citation-comment-editor"]',
    );
    if (field) field.scrollTop = field.scrollHeight;
  }, [inputRef]);
  const [images, setImages] = useState<ReadonlyArray<{ file: File; url: string }>>([]);
  const [attachmentLimitReached, setAttachmentLimitReached] = useState(false);
  const imageUrls = useRef(new Set<string>());
  const readImages = () => images.map(({ file }) => file);
  useEffect(() => {
    const urls = imageUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  useImperativeHandle(dictationRef, () => ({
    finish: (settle) => {
      const field = handleRef.current;
      if (!field?.dictationBlocksSubmission()) return false;
      field.submitAfterDictation(settle);
      return true;
    },
  }));

  const updateImages = (next: typeof images) => {
    setImages(next);
    onDraftChange(
      text,
      next.map(({ file }) => file),
    );
  };
  const submit = (send: boolean) => {
    handleRef.current?.submitAfterDictation((comment) => {
      if (comment.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
        (send ? (onSubmitAndSend ?? onSubmit) : onSubmit)(comment, readImages());
      }
    });
  };

  return (
    <CommentEditorShell
      shellRef={fieldRef}
      data-citation-comment-editor="true"
      images={
        images.length > 0 ? (
          <div className="flex gap-2 overflow-x-auto" aria-label={gt("Comment attachments")}>
            {images.map(({ file, url }) => (
              <div key={url} className="relative shrink-0">
                <img src={url} alt={file.name} className="size-16 rounded-lg border object-cover" />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  className="absolute top-0.5 right-0.5"
                  aria-label={gt("Remove {name}", { name: file.name })}
                  onClick={() => {
                    URL.revokeObjectURL(url);
                    imageUrls.current.delete(url);
                    updateImages(images.filter((image) => image.url !== url));
                    setAttachmentLimitReached(false);
                  }}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : null
      }
      notice={
        attachmentLimitReached ? (
          <p role="status" className="text-xs text-destructive">
            {gt("This comment has reached the attachment limit.")}
          </p>
        ) : null
      }
    >
      <SlubCommentField
        value={text}
        onChange={(next) => {
          setText(next);
          onDraftChange(next, readImages());
        }}
        ariaLabel={gt("Comment on selected text")}
        editorTestId="citation-comment-editor"
        environmentId={environmentId ?? citation.environmentId}
        projectId={projectId}
        dictationFocus={() => [citation.text]}
        ownerKey={JSON.stringify([
          "citation",
          citation.environmentId,
          citation.threadId,
          citation.messageId,
          citation.start,
          citation.end,
        ])}
        editorRef={inputRef}
        handleRef={handleRef}
        onVoiceSetupOpenChange={onVoiceSetupOpenChange}
        onSubmit={submit}
        onCancel={onCancel}
        onPasteImages={(screenshots) => {
          const available = PROVIDER_SEND_TURN_MAX_ATTACHMENTS - images.length;
          setAttachmentLimitReached(screenshots.length > available);
          const additions = screenshots.slice(0, available).map((file) => {
            const url = URL.createObjectURL(file);
            imageUrls.current.add(url);
            return { file, url };
          });
          updateImages([...images, ...additions]);
        }}
      />
    </CommentEditorShell>
  );
}

/**
 * The frame every comment editor shares (selection, paragraph and Design Studio comments): the composer's
 * surface, pictures above the field, notices under it.
 */
export function CommentEditorShell({
  shellRef,
  images,
  notice,
  children,
  className,
  ...rest
}: {
  shellRef?: Ref<HTMLDivElement> | undefined;
  images?: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  "data-citation-comment-editor"?: string;
  "data-paragraph-comment-editor"?: string;
  "data-studio-comment-editor"?: string;
}) {
  return (
    <ComposerSurface.Shell ref={shellRef} className={className} {...rest}>
      <ComposerSurface.Host className="space-y-2 px-3 pt-3 pb-2">
        {images}
        {children}
        {notice}
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}

/**
 * The shared text area set up for a comment: Enter saves, ⌘/Ctrl+Enter saves and sends, Shift+Enter
 * starts a new line, Escape cancels, Save and Cancel sit under the field.
 */
export function SlubCommentField({
  value,
  onChange,
  ariaLabel,
  editorTestId,
  environmentId,
  projectId,
  ownerKey,
  dictationFocus,
  editorRef,
  handleRef,
  onVoiceSetupOpenChange,
  onSubmit,
  onCancel,
  onPasteImages,
  predictionHistory = noHistory,
}: {
  value: string;
  onChange: (text: string) => void;
  ariaLabel: string;
  editorTestId: string;
  environmentId: Parameters<typeof SlubTextArea>[0]["environmentId"];
  projectId?: Parameters<typeof SlubTextArea>[0]["projectId"];
  ownerKey: string;
  dictationFocus?: (() => readonly string[]) | undefined;
  editorRef?: RefObject<ComposerPromptEditorHandle | null> | undefined;
  handleRef?: RefObject<SlubTextAreaHandle | null> | undefined;
  onVoiceSetupOpenChange?: ((open: boolean) => void) | undefined;
  /** `send` is true for ⌘/Ctrl+Enter. */
  onSubmit: (send: boolean) => void;
  onCancel: () => void;
  onPasteImages?: ((files: File[]) => void) | undefined;
  predictionHistory?: (() => string) | undefined;
}) {
  const gt = useGT();
  const tooLong = value.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH;
  return (
    <>
      <SlubTextArea
        variant="comment"
        enter="submit"
        invalid={tooLong}
        value={value}
        onChange={onChange}
        ariaLabel={ariaLabel}
        placeholder={gt("Add a comment…")}
        disabled={false}
        environmentId={environmentId}
        projectId={projectId}
        ownerKey={ownerKey}
        dictationFocus={dictationFocus}
        editorRef={editorRef}
        handleRef={handleRef}
        editorTestId={editorTestId}
        predictionHistory={predictionHistory}
        onVoiceSetupOpenChange={onVoiceSetupOpenChange}
        onPasteImages={onPasteImages}
        onSubmit={onSubmit}
        onCancel={onCancel}
        renderFooter={(dictation) => (
          <div className="flex flex-row-reverse gap-2">
            <Button
              type="button"
              size="xs"
              disabled={dictation.preparing || (tooLong && !dictation.blocksSubmission)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => onSubmit(false)}
            >
              <T>Save</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              tabIndex={-1}
              onPointerDown={(event) => event.preventDefault()}
              onClick={onCancel}
            >
              <T>Cancel</T>
            </Button>
          </div>
        )}
      />
      {tooLong ? (
        <p role="status" className="text-xs text-destructive">
          <T>Comments can contain up to {ASSISTANT_CITATION_MAX_COMMENT_LENGTH} characters.</T>
        </p>
      ) : null}
    </>
  );
}

// Prose fixes (spelling, all-caps emphasis) need a history; a comment has no thread wording of its own.
const noHistory = () => "";
