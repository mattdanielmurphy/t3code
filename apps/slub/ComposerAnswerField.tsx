import type { ThreadQuestionAnswer } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { use, useRef, type ComponentProps } from "react";
import type { ComposerAttachmentInsertion } from "~/components/composerAttachmentInsertion";
import type { ComposerPromptEditorHandle } from "~/components/ComposerPromptEditorTiptap";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "~/components/composerContextPresentation";
import type { ComposerImageAttachment } from "~/composerDraftStore";
import { imageContextReference } from "~/lib/composerContextRecords";
import { useGT } from "gt-react";
import { ComposerImageThumbnail } from "../web/src/components/chat/ComposerImageThumbnail";
import { SlubTextArea } from "./TextArea";

export type { SlubTextAreaHandle as ComposerAnswerFieldHandle } from "./TextArea";

export type AnswerMedia = {
  images: readonly ComposerImageAttachment[];
  open: (id: string) => void;
  remove: (id: string) => void;
};

export type PasteAnswerImages = (files: File[], insertion: ComposerAttachmentInsertion) => void;

export function answerWithoutPictures(answer: ThreadQuestionAnswer, imageId?: string) {
  const target = imageId && toKindScopedComposerContextId("image", imageId);
  const text = replaceComposerContextReferences(answer.text, (ref) =>
    ref.kind === "image" && (!target || ref.contextId === target) ? "" : ref.source,
  );
  if (text === answer.text) return answer;
  return { ...answer, text: !imageId && !text.trim() ? "[Picture]" : text };
}

function pictureIds(text: string) {
  return new Set<string>(
    collectComposerContextReferences(text)
      .filter((ref) => ref.kind === "image")
      .map((ref) => ref.contextId),
  );
}

export function removeAnswerPictures(before: string, after: string, media?: AnswerMedia) {
  if (!media?.images.length) return;
  const previous = pictureIds(before);
  const current = pictureIds(after);
  for (const image of media.images) {
    const { contextId } = imageContextReference(image);
    if (previous.has(contextId) && !current.has(contextId)) media.remove(image.id);
  }
}

export function ComposerAnswerField({
  onPasteImages,
  answerMedia,
  ...props
}: Omit<ComponentProps<typeof SlubTextArea>, "onPasteImages"> & {
  onPasteImages?: PasteAnswerImages | undefined;
  answerMedia?: AnswerMedia | undefined;
}) {
  const gt = useGT();
  const editor = useRef<ComposerPromptEditorHandle>(null);
  const actions = use(ComposerContextActionsContext);
  const ids = pictureIds(props.value);
  const images = answerMedia?.images.filter((image) =>
    ids.has(imageContextReference(image).contextId),
  );
  return (
    <>
      <ComposerContextActionsContext
        value={{ ...actions, expandImage: answerMedia?.open ?? actions.expandImage }}
      >
        <SlubTextArea
          {...props}
          editorRef={editor}
          lengthOverhead={(text) =>
            collectComposerContextReferences(text).reduce(
              (size, ref) => size + (ref.kind === "image" ? ref.source.length : 0),
              0,
            )
          }
          contextRecords={
            images?.length
              ? composerContextRecordsFromDraft({ images, terminalContexts: [] })
              : undefined
          }
          onChange={(text) => {
            props.onChange(text);
            removeAnswerPictures(props.value, text, answerMedia);
          }}
          onPasteImages={
            onPasteImages &&
            ((files) => {
              const insertion = editor.current?.captureAttachmentInsertion();
              if (insertion) onPasteImages(files, insertion);
            })
          }
        />
      </ComposerContextActionsContext>
      {answerMedia && images?.length ? (
        <div className="flex flex-wrap gap-2">
          {images.map(({ id, file, name }) => (
            <div key={id} className="relative">
              <button
                type="button"
                className="size-16 overflow-hidden rounded-lg border"
                aria-label={gt("Preview {name}", { name })}
                onClick={() => answerMedia.open(id)}
              >
                <ComposerImageThumbnail
                  file={file}
                  alt={name}
                  className="size-full object-cover"
                  fallback={name}
                />
              </button>
              <button
                type="button"
                className="absolute end-0 top-0 size-5 rounded-full bg-background text-foreground"
                aria-label={gt("Remove {name}", { name })}
                disabled={props.disabled}
                onClick={() => answerMedia.remove(id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
