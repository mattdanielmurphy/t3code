import { useCallback, useState, type KeyboardEvent } from "react";
import "./composerReadingHeight.css";

export function useComposerReadingHeight(draftKey: string, hasHistory: boolean) {
  const [readingDraftKey, setReadingDraftKey] = useState<string | null>(null);
  const reading = hasHistory && readingDraftKey === draftKey;
  const expand = () => setReadingDraftKey(null);
  const compact = useCallback(() => setReadingDraftKey(draftKey), [draftKey]);

  return {
    onTimelineUserScroll: hasHistory ? compact : undefined,
    composerProps: {
      "data-slub-composer-height": reading ? "reading" : "writing",
      onPointerEnter: reading ? expand : undefined,
      onInputCapture: reading ? expand : undefined,
      onPasteCapture: reading ? expand : undefined,
      onCompositionStartCapture: reading ? expand : undefined,
      onKeyDownCapture: reading
        ? (event: KeyboardEvent<HTMLDivElement>) => {
            if (
              event.target instanceof Element &&
              event.target.closest(".composer-tiptap") &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              (event.key.length === 1 || ["Enter", "Backspace", "Delete"].includes(event.key))
            ) {
              expand();
            }
          }
        : undefined,
    },
  };
}
