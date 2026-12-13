// A cancelled native request can settle long after this call ends or never settle at all.
export async function voiceDeadline<T>(
  parent: AbortSignal,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  parent.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const expired = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      "abort",
      () => reject(new Error("Voice operation stopped")),
      { once: true },
    );
  });
  parent.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, ms);
  try {
    return await Promise.race([expired, work(controller.signal)]);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", cancel);
  }
}
