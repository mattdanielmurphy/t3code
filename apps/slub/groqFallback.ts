export async function withSpeechFallback<T>(input: {
  readonly signal: AbortSignal;
  readonly primaryProvider: string | undefined;
  readonly primary: () => Promise<T>;
  readonly fallbacks: readonly {
    provider: string;
    available: () => boolean | Promise<boolean>;
    transcribe: () => Promise<T>;
    onUsed: (originalError: unknown) => void;
  }[];
  /** A fallback that already worked for this recording; it goes first, before the failing primary. */
  readonly preferred?: string | undefined;
  readonly onFallbackWorked?: ((provider: string) => void) | undefined;
}): Promise<T> {
  input.signal.throwIfAborted();
  const preferred =
    input.preferred === input.primaryProvider
      ? undefined
      : input.fallbacks.find((fallback) => fallback.provider === input.preferred);
  if (preferred) {
    try {
      if (await preferred.available()) {
        const result = await preferred.transcribe();
        input.signal.throwIfAborted();
        return result;
      }
    } catch {
      input.signal.throwIfAborted();
    }
  }
  try {
    const result = await input.primary();
    input.signal.throwIfAborted();
    return result;
  } catch (originalError) {
    input.signal.throwIfAborted();
    for (const fallback of input.fallbacks) {
      if (fallback.provider === input.primaryProvider || fallback === preferred) continue;
      input.signal.throwIfAborted();
      try {
        if (!(await fallback.available())) continue;
        const result = await fallback.transcribe();
        input.signal.throwIfAborted();
        input.onFallbackWorked?.(fallback.provider);
        try {
          fallback.onUsed(originalError);
        } catch {}
        return result;
      } catch {
        input.signal.throwIfAborted();
      }
    }
    throw originalError;
  }
}
