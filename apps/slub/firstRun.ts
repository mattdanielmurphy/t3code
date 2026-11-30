import { CloudSpeechModelId } from "@t3tools/contracts";

import type {
  CloudSpeechKeys,
  EnvironmentId,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export function shouldOfferSlubAccount(storage: Pick<Storage, "getItem">, signedIn: boolean) {
  return !signedIn && storage.getItem("slub.accountOnboarding.v1") !== "done";
}

/** The Whisper model OpenRouter serves when no Groq key is saved or Groq runs out of quota. */
export const OPENROUTER_WHISPER = Schema.decodeSync(CloudSpeechModelId)(
  "openai/whisper-large-v3-turbo",
);

/**
 * Build-time edits add Groq to the contracts, which the type checker cannot see (it reads the
 * unedited upstream source), so these two types widen the upstream ones by hand.
 */
export type SlubCloudKeys = CloudSpeechKeys & { readonly groq?: boolean };
export type SlubDestination =
  | VoiceTranscriptionDestination
  | { readonly kind: "cloud"; readonly provider: "groq"; readonly environmentId: EnvironmentId }
  | { readonly kind: "device" };

/**
 * Zero-setup dictation choice: a saved Groq key, then a saved OpenRouter key (only when its
 * catalog lists the Whisper model), then Apple on-device speech, then any other saved key or
 * installed environment engine.
 */
export function firstRunDestination(input: {
  appleAvailable: boolean;
  environmentId: EnvironmentId | null;
  keys?: SlubCloudKeys;
  /** Set only when OpenRouter's transcription catalog lists `OPENROUTER_WHISPER`. */
  openRouterWhisperListed?: boolean;
  environmentReady?: boolean;
}): SlubDestination | null {
  const { environmentId, keys } = input;
  if (environmentId && keys?.groq) return { kind: "cloud", provider: "groq", environmentId };
  if (environmentId && keys?.openrouter && input.openRouterWhisperListed)
    return {
      kind: "cloud",
      provider: "openrouter",
      model: OPENROUTER_WHISPER,
      environmentId,
    };
  if (input.appleAvailable) return { kind: "device" };
  if (!environmentId) return null;
  for (const provider of ["openai", "xai"] as const) {
    if (keys?.[provider]) return { kind: "cloud", provider, environmentId };
  }
  if (input.environmentReady) return { kind: "environment", environmentId };
  return null;
}
