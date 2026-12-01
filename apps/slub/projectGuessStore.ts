import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import {
  useComposerDraftStore,
  type ComposerFileAttachment,
  type DraftId,
} from "../web/src/composerDraftStore";
import { moveDraftToProject } from "../web/src/lib/moveDraftToProject";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { readProjects } from "../web/src/state/entities";
import { serverEnvironment } from "../web/src/state/server";
import {
  createGuessController,
  effectiveChoice,
  EMPTY_GUESS_STATE,
  type GuessChoice,
  type GuessController,
  type GuessDraft,
  type GuessProject,
  type GuessState,
} from "./projectGuessController.ts";
import type { SlubProjectGuessInput, SlubProjectGuessResult } from "./projectGuessContract.ts";
import { downscaleImageForGuess } from "./projectGuessImages.ts";

type EnvironmentInput<T> = { readonly environmentId: EnvironmentId; readonly input: T };

// Added to `serverEnvironment` by the overlay at build time; the unmodified source lacks it.
const slubCommands = serverEnvironment as unknown as {
  readonly slubProjectGuess: AtomCommand<
    EnvironmentInput<SlubProjectGuessInput>,
    SlubProjectGuessResult,
    unknown
  >;
};

/** What is sent as text: the start of the draft and of any pasted text, which the server cuts. */
const GUESS_TEXT_CHARS = 2500;
const GUESS_MAX_IMAGES = 2;

const controllers = new Map<DraftId, GuessController>();
const states = new Map<DraftId, GuessState>();
const listeners = new Set<() => void>();

const pastedTextCache = new WeakMap<File, Promise<string>>();

function readPastedText(file: ComposerFileAttachment): Promise<string> {
  if (file.source?._tag !== "pasted-text" || file.file === null) return Promise.resolve("");
  const cached = pastedTextCache.get(file.file);
  if (cached !== undefined) return cached;
  const text = file.file.text().then(
    (value) => value.slice(0, GUESS_TEXT_CHARS),
    () => "",
  );
  pastedTextCache.set(file.file, text);
  return text;
}

/** The draft as the server wants it: text (with pasted text and file names) and small images. */
async function readGuessInput(
  draftId: DraftId,
): Promise<{ environmentId: EnvironmentId; input: SlubProjectGuessInput } | null> {
  const store = useComposerDraftStore.getState();
  const session = store.getDraftSession(draftId);
  const draft = store.getComposerDraft(draftId);
  if (session === null || draft === null) return null;
  const pasted = await Promise.all(draft.files.map(readPastedText));
  const names = draft.files
    .filter((file) => file.source?._tag !== "pasted-text")
    .map((file) => file.name);
  const text = [
    draft.prompt.trim(),
    ...pasted.filter((value) => value.trim() !== ""),
    names.length > 0 ? `Attached files: ${names.join(", ")}` : "",
  ]
    .filter((part) => part !== "")
    .join("\n\n")
    .slice(0, GUESS_TEXT_CHARS);
  const images = (
    await Promise.all(
      draft.images.slice(0, GUESS_MAX_IMAGES).map((image) => downscaleImageForGuess(image.file)),
    )
  ).flatMap((url) => (url === null ? [] : [url]));
  return { environmentId: session.environmentId, input: { text, images } };
}

function publish(draftId: DraftId, state: GuessState) {
  states.set(draftId, state);
  for (const listener of listeners) listener();
}

function controllerFor(draftId: DraftId): GuessController {
  const existing = controllers.get(draftId);
  if (existing !== undefined) return existing;
  const created = createGuessController({
    onChange: (state) => publish(draftId, state),
    ask: async ({ origin }) => {
      try {
        const read = await readGuessInput(draftId);
        if (read === null) return null;
        const originId = origin?.environmentId === read.environmentId ? origin.projectId : null;
        const result = await runAtomCommand(
          appAtomRegistry,
          slubCommands.slubProjectGuess,
          {
            environmentId: read.environmentId,
            input: { ...read.input, ...(originId === null ? {} : { originProjectId: originId }) },
          },
          { reportFailure: false, reportDefect: false },
        );
        return result._tag === "Success" ? result.value : null;
      } catch {
        return null;
      }
    },
  });
  controllers.set(draftId, created);
  return created;
}

/** The draft's content changed; keeps the guess current. */
export function updateProjectGuess(draftId: DraftId, draft: GuessDraft) {
  controllerFor(draftId).update(draft);
}

/** Notes where ⌘N was pressed, so the guess leans toward the project the user just left. */
export function recordDraftOrigin(draftId: DraftId, origin: GuessProject | null) {
  controllerFor(draftId).setOrigin(origin);
}

/**
 * The project ⌘N was pressed in, for `recordDraftOrigin`. Null when the user was not in a real
 * project (a projectless draft or thread, or nothing open): there is nothing to lean toward.
 */
export function originForNewDraft(
  source: { readonly environmentId: EnvironmentId; readonly projectId: string } | null | undefined,
  scratchRootFor: (environmentId: EnvironmentId) => string | null,
): GuessProject | null {
  if (source === null || source === undefined) return null;
  const project = readProjects().find(
    (entry) => entry.environmentId === source.environmentId && entry.id === source.projectId,
  );
  if (project === undefined || isScratchProject(project, scratchRootFor(source.environmentId))) {
    return null;
  }
  return { environmentId: source.environmentId, projectId: source.projectId };
}

/** A pick from the menu. `null` hands the choice back to the guess. */
export function chooseProjectForDraft(draftId: DraftId, choice: GuessChoice | null) {
  controllerFor(draftId).setManual(choice);
}

export function resetProjectGuess(draftId: DraftId) {
  controllers.get(draftId)?.reset();
  controllers.delete(draftId);
  states.delete(draftId);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProjectGuessState(draftId: DraftId | null): GuessState {
  return useSyncExternalStore(
    subscribe,
    () => (draftId === null ? EMPTY_GUESS_STATE : (states.get(draftId) ?? EMPTY_GUESS_STATE)),
    () => EMPTY_GUESS_STATE,
  );
}

/**
 * Before a send: moves a projectless draft to the project the guess (or the user's pick) chose, so
 * the first turn runs in that project's folder. Returns true when the draft was retargeted. The
 * draft keeps everything it holds; "no project" and an unknown project leave it alone.
 */
export function retargetDraftToChoice(draftId: DraftId): boolean {
  const state = states.get(draftId);
  if (state === undefined) return false;
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  if (session === null) return false;
  const choice = effectiveChoice(state, session.environmentId);
  if (choice.kind !== "project") return false;
  const project = readProjects().find(
    (entry) =>
      entry.environmentId === choice.project.environmentId && entry.id === choice.project.projectId,
  );
  if (
    project === undefined ||
    (session.projectId === project.id && session.environmentId === project.environmentId)
  ) {
    return false;
  }
  const moved = moveDraftToProject(draftId, project);
  if (moved) {
    // The draft is no longer projectless; whatever was guessed for it is spent.
    resetProjectGuess(draftId);
  }
  return moved;
}
