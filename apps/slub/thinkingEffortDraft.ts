import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useComposerDraftStore } from "../web/src/composerDraftStore";
import { effortOptionValue, supportsAutoEffort } from "./thinkingEffort.ts";

/**
 * A manual effort pick applies to the next prompt only. Once that prompt is sent, drop the
 * draft's pick so the composer shows the thread's own mode again (Auto, or its lock).
 */
export function releaseOneShotEffort(target: unknown, driver: string): void {
  if (typeof target === "string" || target === null || typeof target !== "object") return;
  if (!supportsAutoEffort(driver)) return;
  const threadRef = target as ScopedThreadRef;
  const store = useComposerDraftStore.getState();
  const draft = store.draftsByThreadKey[scopedThreadKey(threadRef)];
  if (!draft?.modelSelectionExplicit || !draft.activeProvider) return;
  const pick = draft.modelSelectionByProvider[draft.activeProvider];
  if (!pick || effortOptionValue(pick, driver) === undefined) return;
  store.releaseModelSelection(threadRef, pick);
}
