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
  useSyncExternalStore,
  type Ref,
  type RefObject,
} from "react";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import { ComposerContextActionsContext } from "~/components/composerContextActions";
import { ComposerSurface } from "~/components/chat/ComposerSurface";
import { Button } from "~/components/ui/button";
import { TextFieldSpeechControls } from "~/speech/useTextFieldSpeech";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { useDictationShortcut } from "~/speech/useDictationShortcut";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { appAtomRegistry } from "~/rpc/atomRegistry";

const emptyContext = new Map();
const noSkills: [] = [];
const subscribeKeybindings = (listener: () => void) =>
  appAtomRegistry.subscribe(primaryServerKeybindingsAtom, listener);
const readKeybindings = () => appAtomRegistry.get(primaryServerKeybindingsAtom);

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
  const [draft, setDraft] = useState(() => {
    const text = citation.comment ?? "";
    return { text, cursor: text.length };
  });
  const fieldRef = useRef<HTMLDivElement>(null);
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
  const speech = useEnvironmentSpeechInput({
    environmentId: environmentId ?? citation.environmentId,
    projectId,
    ownerKey: JSON.stringify([
      "citation",
      citation.environmentId,
      citation.threadId,
      citation.messageId,
      citation.start,
      citation.end,
    ]),
    offerSetup: false,
    readDraft: () => ({
      text: inputRef.current?.readSnapshot().value ?? draft.text,
      selection: inputRef.current?.readSelectionRange() ?? {
        start: draft.cursor,
        end: draft.cursor,
      },
    }),
    commitDraft: (text, selection) => {
      setDraft({ text, cursor: selection.end });
      onDraftChange(text, readImages());
      requestAnimationFrame(() => inputRef.current?.focusAt(selection.end));
    },
  });
  const shortcutLabel = useDictationShortcut({
    keybindings: useSyncExternalStore(subscribeKeybindings, readKeybindings, readKeybindings),
    speech,
    disabled: false,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: fieldRef,
  });
  const setupOpen = speech.setup.open;
  useEffect(() => {
    onVoiceSetupOpenChange(setupOpen);
    return () => onVoiceSetupOpenChange(false);
  }, [onVoiceSetupOpenChange, setupOpen]);
  useEffect(() => {
    const urls = imageUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  useImperativeHandle(dictationRef, () => ({
    finish: (settle) => {
      if (!speech.blocksSubmission || speech.preparing) return false;
      speech.submitAfterDictation(settle);
      return true;
    },
  }));

  const updateImages = (next: typeof images) => {
    setImages(next);
    onDraftChange(
      draft.text,
      next.map(({ file }) => file),
    );
  };
  const tooLong = draft.text.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH;
  const submit = (send: boolean) => {
    speech.submitAfterDictation((text) => {
      if (text.length <= ASSISTANT_CITATION_MAX_COMMENT_LENGTH) {
        (send ? (onSubmitAndSend ?? onSubmit) : onSubmit)(text, readImages());
      }
    });
  };

  return (
    <ComposerSurface.Shell
      ref={fieldRef}
      data-citation-comment-editor="true"
      onKeyDownCapture={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (speech.state.phase !== "idle") speech.cancel();
          else onCancel();
        } else if (
          event.key === "Enter" &&
          !event.shiftKey &&
          event.target instanceof HTMLElement &&
          event.target.closest('[data-testid="citation-comment-editor"]')
        ) {
          event.preventDefault();
          event.stopPropagation();
          submit(event.metaKey || event.ctrlKey);
        }
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <ComposerSurface.Host className="space-y-2 px-3 pt-3 pb-2">
        {images.length > 0 ? (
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
        ) : null}
        <ComposerPromptEditorTiptap
          editorRef={inputRef}
          ariaLabel={gt("Comment on selected text")}
          {...{ editorTestId: "citation-comment-editor", ariaInvalid: tooLong }}
          literalText
          value={draft.text}
          cursor={draft.cursor}
          contextRecords={emptyContext}
          skills={noSkills}
          disabled={speech.freezesEditor}
          placeholder={gt("Add a comment…")}
          className="min-h-[calc(3lh+--spacing(2))] max-h-[25dvh]"
          onChange={(text, cursor, _expanded, _adjacent, _contexts, changed) => {
            setDraft({ text, cursor });
            if (changed) onDraftChange(text, readImages());
          }}
          onPaste={(event) => {
            if (speech.freezesEditor) return;
            const screenshots = Array.from(event.clipboardData.files).filter((file) =>
              file.type.startsWith("image/"),
            );
            if (screenshots.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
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
        {tooLong ? (
          <p role="status" className="text-xs text-destructive">
            <T>Comments can contain up to {ASSISTANT_CITATION_MAX_COMMENT_LENGTH} characters.</T>
          </p>
        ) : null}
        {attachmentLimitReached ? (
          <p role="status" className="text-xs text-destructive">
            {gt("This comment has reached the attachment limit.")}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="flex flex-row-reverse gap-2">
            <Button
              type="button"
              size="xs"
              disabled={speech.preparing || (tooLong && !speech.blocksSubmission)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => submit(false)}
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
          <TextFieldSpeechControls speech={{ ...speech, shortcutLabel }} />
        </div>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
