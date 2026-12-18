import type {
  CloudSpeechKeys,
  EnvironmentId,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";

export const SLUB_IPHONE_URL = "https://testflight.apple.com/join/M9xuUJHv";

/**
 * Build-time edits add Slub Dictation to the contracts, which the type checker cannot see (it
 * reads the unedited upstream source), so these two types widen the upstream ones by hand.
 */
export type SlubCloudKeys = CloudSpeechKeys & { readonly slub?: boolean };
export type SlubDestination =
  | VoiceTranscriptionDestination
  | { readonly kind: "cloud"; readonly provider: "slub"; readonly environmentId: EnvironmentId }
  | { readonly kind: "device" };

/**
 * Cloud dictation providers that Slub Code no longer offers. A saved choice of one of them is
 * replaced by the first-run choice (Slub Dictation when its token is saved, else Apple Speech).
 */
export const RETIRED_DICTATION_PROVIDERS: readonly string[] = [
  "deepgram",
  "groq",
  "openrouter",
  "openai",
  "xai",
];

/** True for a saved audio choice (the raw localStorage value) that names a retired provider. */
export function isRetiredDictationChoice(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const choice = JSON.parse(raw) as unknown;
    const grant =
      choice && typeof choice === "object" && "pending" in choice
        ? (choice as { pending: unknown }).pending
        : choice;
    const destination =
      grant && typeof grant === "object" && "destination" in grant
        ? (grant as { destination: { kind?: unknown; provider?: unknown } }).destination
        : null;
    return (
      destination?.kind === "cloud" &&
      typeof destination.provider === "string" &&
      RETIRED_DICTATION_PROVIDERS.includes(destination.provider)
    );
  } catch {
    return false;
  }
}

/**
 * Zero-setup dictation choice: Slub Dictation when its app token is saved, then Apple on-device
 * speech, then an installed environment engine. Deepgram, Groq and OpenRouter keys are no longer
 * used for dictation (Slub Dictation holds the only speech keys).
 */
export function firstRunDestination(input: {
  appleAvailable: boolean;
  environmentId: EnvironmentId | null;
  keys?: SlubCloudKeys;
  environmentReady?: boolean;
}): SlubDestination | null {
  const { environmentId, keys } = input;
  if (environmentId && keys?.slub) return { kind: "cloud", provider: "slub", environmentId };
  if (input.appleAvailable) return { kind: "device" };
  if (!environmentId) return null;
  if (input.environmentReady) return { kind: "environment", environmentId };
  return null;
}
