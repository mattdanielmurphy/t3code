import { CloudSpeechError } from "@t3tools/contracts";

/**
 * The client only sees a rate limit as the server's message text, so compare against the message
 * the same contract produces; it cannot drift from what the server sends.
 */
const GROQ_RATE_LIMIT_MESSAGE = new CloudSpeechError({
  // "groq" exists only in the build-time contracts edit, which the type checker cannot see.
  provider: "groq" as "openai",
  reason: "rate-limit",
}).message;

export function isGroqRateLimit(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { message?: unknown }).message === GROQ_RATE_LIMIT_MESSAGE
  );
}

/**
 * Groq's free tier has hourly and daily audio limits. When one is hit and an OpenRouter key is
 * saved, the same audio goes to OpenRouter's Whisper instead of failing the recording.
 */
export async function withGroqFallback<T>(input: {
  readonly provider: string | undefined;
  readonly primary: () => Promise<T>;
  readonly openRouterSaved: () => Promise<boolean>;
  readonly fallback: () => Promise<T>;
  readonly onFallback: () => void;
}): Promise<T> {
  try {
    return await input.primary();
  } catch (error) {
    if (input.provider !== "groq" || !isGroqRateLimit(error) || !(await input.openRouterSaved()))
      throw error;
    input.onFallback();
    return input.fallback();
  }
}
