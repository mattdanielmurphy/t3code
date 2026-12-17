/**
 * The Slub browser extension's side panel frames the app. These helpers talk to that panel only:
 * the parent must be a Chrome extension page, and replies go to that origin alone.
 */
export function extensionParentOrigin(win: Window = window): string | null {
  if (win.parent === win) return null;
  const origin = win.location.ancestorOrigins?.[0];
  return origin?.startsWith("chrome-extension://") ? origin : null;
}

export function postToExtension(message: Record<string, unknown>, win: Window = window): boolean {
  const origin = extensionParentOrigin(win);
  if (origin === null) return false;
  win.parent.postMessage({ ...message, source: "slub-code-extension" }, origin);
  return true;
}

export function extensionMessage(
  event: MessageEvent,
  win: Window = window,
): { readonly type: string; readonly [key: string]: unknown } | null {
  const origin = extensionParentOrigin(win);
  const data: unknown = event.data;
  if (origin === null || event.source !== win.parent || event.origin !== origin) return null;
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;
  return record.source === "slub-extension" && typeof record.type === "string"
    ? (record as { type: string })
    : null;
}
