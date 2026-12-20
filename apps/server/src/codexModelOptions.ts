import type { CodexSettings, ModelSelection, ServerProviderModel } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import {
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
} from "@t3tools/shared/model";

// https://learn.chatgpt.com/docs/pricing?codex-pricing-speed=fast
// The native desktop Business badge uses this exclusive UTC boundary.
export function businessFastOfferActive(): boolean {
  return DateTime.toEpochMillis(DateTime.nowUnsafe()) < Date.UTC(2027, 0, 1);
}

export function isCodexFastTier(id: string): boolean {
  return id === "priority" || id === "fast";
}

export function getCodexServiceTierOptionValue(
  modelSelection: ModelSelection | null | undefined,
  settings?: Pick<CodexSettings, "standardRateFastWorkspaceId">,
  models?: ReadonlyArray<ServerProviderModel>,
): string | undefined {
  const legacyFast = getModelSelectionBooleanOptionValue(modelSelection, "fastMode");
  const requested =
    getModelSelectionStringOptionValue(modelSelection, "serviceTier") ??
    (legacyFast === true ? "fast" : undefined);
  if (!settings?.standardRateFastWorkspaceId) return requested;

  // Omission inherits config.toml or the resumed thread, which can still be priority.
  // Only the verified catalog exposes Fast on this instance. Recheck the time even
  // when using a cached catalog or retrying an earlier turn.
  if (!businessFastOfferActive() || (requested && !isCodexFastTier(requested))) {
    return "default";
  }
  const tier = models
    ?.find((model) => model.slug === modelSelection?.model)
    ?.capabilities?.optionDescriptors?.find((option) => option.id === "serviceTier");
  if (tier?.type !== "select") return "default";
  const fast = tier.options.find((option) => isCodexFastTier(option.id));
  if (!fast) return "default";
  // Pin the verified selection instead of inheriting a different saved thread tier.
  return requested || (legacyFast !== false && tier.currentValue === fast.id) ? fast.id : "default";
}
