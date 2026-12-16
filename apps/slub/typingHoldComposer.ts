import {
  composerDraftHasUserContent,
  useComposerDraftStore,
  type ComposerThreadTarget,
} from "../web/src/composerDraftStore";
import type { ComposerActivity } from "./typingHold";

/** Typing in a thread's composer: any change to its text or attachments. */
export function composerActivity(target: ComposerThreadTarget): ComposerActivity {
  const read = () => useComposerDraftStore.getState().getComposerDraft(target);
  const signature = () => {
    const draft = read();
    return draft === null
      ? ""
      : `${draft.prompt}\u0000${draft.images.length}\u0000${draft.files.length}`;
  };
  return {
    hasContent: () => composerDraftHasUserContent(read()),
    subscribe: (onChange) => {
      let last = signature();
      return useComposerDraftStore.subscribe(() => {
        const next = signature();
        if (next === last) return;
        last = next;
        onChange();
      });
    },
  };
}
