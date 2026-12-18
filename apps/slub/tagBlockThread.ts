// Opens one #project block of a draft in a new thread of that project, as an unsent draft.
import type { ModelSelection, ScopedProjectRef } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { createContext } from "react";
import {
  DraftId,
  resolveComposerDraftKey,
  useComposerDraftStore,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
} from "../web/src/composerDraftStore";
import type { NewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import {
  fileContextReference,
  imageContextReference,
  previewAnnotationContextId,
  reviewCommentContextId,
  terminalContextReference,
} from "../web/src/lib/composerContextRecords";
import { setCarriedContext } from "./carriedContext";
import { splitTagBlock } from "./projectTags";

/** The composer a chip sits in: the draft it edits and the model it would send with. */
export interface TagBlockSource {
  readonly target: ComposerThreadTarget;
  readonly modelSelection: ModelSelection;
}

export const TagBlockSourceContext = createContext<TagBlockSource | null>(null);

type DraftAttachments = Pick<
  ComposerThreadDraftState,
  | "images"
  | "files"
  | "terminalContexts"
  | "previewAnnotations"
  | "reviewComments"
  | "threadContexts"
  | "environmentContexts"
>;

const referencedIds = (text: string) =>
  new Set<string>(collectComposerContextReferences(text).map((reference) => reference.contextId));

/** The pasted images, files and mentions whose chips are among `ids`. */
function attachmentsFor(draft: DraftAttachments, ids: ReadonlySet<string>): DraftAttachments {
  const previewAnnotations = draft.previewAnnotations.filter((annotation) =>
    ids.has(previewAnnotationContextId(annotation.id)),
  );
  // An annotation's screenshot shares its id and has no chip of its own.
  const annotationIds = new Set(previewAnnotations.map((annotation) => annotation.id));
  return {
    images: draft.images.filter(
      (image) => ids.has(imageContextReference(image).contextId) || annotationIds.has(image.id),
    ),
    files: draft.files.filter((file) => ids.has(fileContextReference(file).contextId)),
    terminalContexts: draft.terminalContexts.filter((context) =>
      ids.has(terminalContextReference(context).contextId),
    ),
    previewAnnotations,
    reviewComments: draft.reviewComments.filter((comment) =>
      ids.has(reviewCommentContextId(comment.id)),
    ),
    threadContexts: draft.threadContexts.filter((record) => ids.has(record.contextId)),
    environmentContexts: draft.environmentContexts.filter((record) => ids.has(record.contextId)),
  };
}

/** `items` minus those in `moved`, unless `kept` still needs them. Matched by id: uploads replace the objects. */
function staying<T>(
  items: ReadonlyArray<T>,
  moved: ReadonlyArray<T>,
  kept: ReadonlyArray<T>,
  idOf: (item: T) => string,
): T[] {
  const keptIds = new Set(kept.map(idOf));
  const leaving = new Set(moved.map(idOf).filter((id) => !keptIds.has(id)));
  return leaving.size === 0 ? [...items] : items.filter((item) => !leaving.has(idOf(item)));
}

const byId = (item: { readonly id: string }) => item.id;
const byContextId = (item: { readonly contextId: string }) => item.contextId;

/**
 * Nothing in the original draft changes until the new draft holds the block, so a failure
 * anywhere leaves the original exactly as it was. Returns whether the new thread opened.
 */
export async function openTagBlockInNewThread(input: {
  readonly source: TagBlockSource;
  /** Which chip was pressed, counted in document order. */
  readonly tokenIndex: number;
  readonly blockId: string;
  readonly project: ScopedProjectRef;
  readonly keepCopy: boolean;
  readonly newThread: NewThreadHandler;
}): Promise<boolean> {
  const store = useComposerDraftStore.getState();
  const sourceDraft = store.getComposerDraft(input.source.target);
  const split = splitTagBlock(sourceDraft?.prompt ?? "", input.tokenIndex);
  if (!sourceDraft || !split || split.tag.blockId !== input.blockId) return false;

  const moving = attachmentsFor(sourceDraft, referencedIds(split.block));
  const promptsBefore = new Map(
    Object.entries(useComposerDraftStore.getState().draftsByThreadKey).map(([key, draft]) => [
      key,
      draft.prompt,
    ]),
  );
  const opened = await input.newThread(input.project, { prompt: split.block }).catch(() => null);
  if (!opened) {
    // The draft is written before the thread is shown; one that never showed would be a stray copy.
    for (const [key, draft] of Object.entries(useComposerDraftStore.getState().draftsByThreadKey)) {
      if (draft.prompt === split.block && promptsBefore.get(key) !== split.block) {
        store.setPrompt(DraftId.make(key), "");
      }
    }
    return false;
  }
  const draftKey = opened.draftId;
  // The handler never writes over a draft that already has text; it would have kept its own.
  if ((store.getComposerDraft(draftKey)?.prompt ?? "") !== split.block) return false;

  store.setModelSelection(draftKey, input.source.modelSelection, { replaceOptions: true });
  useComposerDraftStore.setState((state) => {
    const draft = state.draftsByThreadKey[draftKey];
    if (!draft) return state;
    return {
      draftsByThreadKey: {
        ...state.draftsByThreadKey,
        [draftKey]: {
          ...draft,
          // Each draft releases its own preview when it is sent or cleared.
          images: [
            ...draft.images,
            ...moving.images.map((image) => ({
              ...image,
              previewUrl: URL.createObjectURL(image.file),
            })),
          ],
          files: [...draft.files, ...moving.files],
          terminalContexts: [
            ...draft.terminalContexts,
            ...moving.terminalContexts.map((context) => ({
              ...context,
              threadId: opened.threadId,
            })),
          ],
          previewAnnotations: [...draft.previewAnnotations, ...moving.previewAnnotations],
          reviewComments: [...draft.reviewComments, ...moving.reviewComments],
          threadContexts: [...draft.threadContexts, ...moving.threadContexts],
          environmentContexts: [...draft.environmentContexts, ...moving.environmentContexts],
        },
      },
    };
  });
  // Chips in the context point at attachments that stay behind, so only their names travel.
  setCarriedContext(
    draftKey,
    replaceComposerContextReferences(split.context, (reference) => reference.label),
    new Set(Object.keys(useComposerDraftStore.getState().draftThreadsByThreadKey)),
  );

  if (input.keepCopy) {
    store.setPrompt(input.source.target, split.kept);
    return true;
  }
  // What the remaining text still points at stays with it.
  const kept = attachmentsFor(sourceDraft, referencedIds(split.without));
  const keptImageIds = new Set(kept.images.map(byId));
  for (const image of moving.images) {
    if (!keptImageIds.has(image.id)) store.removeImage(input.source.target, image.id);
  }
  const sourceKey = resolveComposerDraftKey(useComposerDraftStore.getState(), input.source.target);
  useComposerDraftStore.setState((state) => {
    const draft = sourceKey === null ? undefined : state.draftsByThreadKey[sourceKey];
    if (sourceKey === null || !draft) return state;
    return {
      draftsByThreadKey: {
        ...state.draftsByThreadKey,
        [sourceKey]: {
          ...draft,
          files: staying(draft.files, moving.files, kept.files, byId),
          terminalContexts: staying(
            draft.terminalContexts,
            moving.terminalContexts,
            kept.terminalContexts,
            byId,
          ),
          previewAnnotations: staying(
            draft.previewAnnotations,
            moving.previewAnnotations,
            kept.previewAnnotations,
            byId,
          ),
          reviewComments: staying(
            draft.reviewComments,
            moving.reviewComments,
            kept.reviewComments,
            byId,
          ),
          threadContexts: staying(
            draft.threadContexts,
            moving.threadContexts,
            kept.threadContexts,
            byContextId,
          ),
          environmentContexts: staying(
            draft.environmentContexts,
            moving.environmentContexts,
            kept.environmentContexts,
            byContextId,
          ),
        },
      },
    };
  });
  // Last, so a draft left with nothing is dropped like any emptied draft.
  store.setPrompt(input.source.target, split.without);
  return true;
}
