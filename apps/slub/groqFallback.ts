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
}): Promise<T> {
  input.signal.throwIfAborted();
  try {
    const result = await input.primary();
    input.signal.throwIfAborted();
    return result;
  } catch (originalError) {
    input.signal.throwIfAborted();
    for (const fallback of input.fallbacks) {
      if (fallback.provider === input.primaryProvider) continue;
      input.signal.throwIfAborted();
      try {
        if (!(await fallback.available())) continue;
        const result = await fallback.transcribe();
        input.signal.throwIfAborted();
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
