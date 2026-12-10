import type { ScopedProjectRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { useComposerDraftStore, type DraftId } from "../web/src/composerDraftStore";
import { moveDraftToProject } from "../web/src/lib/moveDraftToProject";
import { readProjects } from "../web/src/state/entities";

export type DraftSendTarget =
  | { readonly kind: "auto" }
  | { readonly kind: "none" }
  | { readonly kind: "project"; readonly project: ScopedProjectRef };

const auto: DraftSendTarget = { kind: "auto" };
const choices = new Map<DraftId, DraftSendTarget>();
const listeners = new Set<() => void>();

export function readDraftSendTarget(draftId: DraftId): DraftSendTarget {
  return choices.get(draftId) ?? auto;
}

export function chooseProjectForDraft(draftId: DraftId, choice: DraftSendTarget) {
  if (choice.kind === "auto") choices.delete(draftId);
  else choices.set(draftId, choice);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDraftSendTarget(draftId: DraftId): DraftSendTarget {
  return useSyncExternalStore(
    subscribe,
    () => readDraftSendTarget(draftId),
    () => auto,
  );
}

export function retargetDraftToChoice(draftId: DraftId): boolean {
  const choice = readDraftSendTarget(draftId);
  if (choice.kind !== "project") return false;
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  if (session === null) return false;
  const project = readProjects().find(
    (entry) =>
      entry.environmentId === choice.project.environmentId &&
      entry.id === choice.project.projectId &&
      entry.archivedAt == null,
  );
  if (
    project === undefined ||
    (session.projectId === project.id && session.environmentId === project.environmentId)
  ) {
    return false;
  }
  const moved = moveDraftToProject(draftId, project);
  if (moved) chooseProjectForDraft(draftId, auto);
  return moved;
}
