import { useState, type ComponentProps } from "react";
import { useGT } from "gt-react";
import { ComposerImageThumbnail } from "../web/src/components/chat/ComposerImageThumbnail";
import { SlubTextArea } from "./TextArea";

export type { SlubTextAreaHandle as ComposerAnswerFieldHandle } from "./TextArea";

export type AnswerMedia = {
  images: readonly { id: string; file: File; name: string }[];
  open: (id: string) => void;
  remove: (id: string) => void;
};

export type PasteAnswerImages = (files: File[], onIds?: (ids: string[]) => void) => void;

// Only remember which attachments originated here. The draft owns the files,
// so removing a chip in the message also removes the corresponding preview.
export function ComposerAnswerField({
  onPasteImages,
  answerMedia,
  ...props
}: Omit<ComponentProps<typeof SlubTextArea>, "onPasteImages"> & {
  onPasteImages?: PasteAnswerImages | undefined;
  answerMedia?: AnswerMedia | undefined;
}) {
  const gt = useGT();
  const [ids, setIds] = useState<string[]>([]);
  const images = answerMedia?.images.filter((image) => ids.includes(image.id));
  return (
    <>
      <SlubTextArea
        {...props}
        onPasteImages={
          onPasteImages &&
          ((files) => onPasteImages(files, (next) => setIds((current) => [...current, ...next])))
        }
      />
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
