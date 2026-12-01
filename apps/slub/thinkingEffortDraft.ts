import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ProviderInstanceId, ScopedThreadRef } from "@t3tools/contracts";

import { useComposerDraftStore } from "../web/src/composerDraftStore";
import { effortOptionValue, supportsAutoEffort, withoutOneShotEffort } from "./thinkingEffort.ts";

/** Sticky state from before picks stopped being remembered must not seed the next new thread. */
function scrubStickyEffort(instanceId: ProviderInstanceId, driver: string): void {
  useComposerDraftStore.setState((state) => {
    const sticky = state.stickyModelSelectionByProvider[instanceId];
    const remembered = state.stickyOptionsByModelByProvider[instanceId];
    const stickyOptions = withoutOneShotEffort(sticky?.options, driver);
    const staleSticky = sticky !== undefined && stickyOptions?.length !== sticky.options?.length;
    const staleModels =
      remembered !== undefined &&
      Object.values(remembered).some(
        (value) => withoutOneShotEffort(value, driver)?.length !== value?.length,
      );
    if (!staleSticky && !staleModels) return state;
    const nextSticky = { ...state.stickyModelSelectionByProvider };
    if (staleSticky) {
      const { options: _options, ...bare } = sticky;
      nextSticky[instanceId] = stickyOptions ? { ...bare, options: [...stickyOptions] } : bare;
    }
    const nextRemembered = { ...state.stickyOptionsByModelByProvider };
    if (staleModels) {
      nextRemembered[instanceId] = Object.fromEntries(
        Object.entries(remembered).flatMap(([model, value]) => {
          const kept = withoutOneShotEffort(value, driver);
          return kept ? [[model, [...kept]]] : [];
        }),
      );
    }
    return {
      stickyModelSelectionByProvider: nextSticky,
      stickyOptionsByModelByProvider: nextRemembered,
    };
  });
}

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
  scrubStickyEffort(pick.instanceId, driver);
}
