/** The shared speech relay's public health check (no token; it never shows keys). */
export const SLUB_DICTATION_HEALTH_URL = "https://vps.mattmurphy.ca/slub-dictation/health";

export type SlubDictationHealth =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "offline" | "no-engine" };

export async function checkSlubDictation(
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<SlubDictationHealth> {
  try {
    const response = await fetcher(SLUB_DICTATION_HEALTH_URL, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(6_000)])
        : AbortSignal.timeout(6_000),
      cache: "no-store",
    });
    if (!response.ok) return { ok: false, reason: "offline" };
    const body = (await response.json()) as { ok?: unknown; service?: unknown };
    if (body.service !== "slub-dictation") return { ok: false, reason: "offline" };
    return body.ok === true ? { ok: true } : { ok: false, reason: "no-engine" };
  } catch {
    return { ok: false, reason: "offline" };
  }
}
