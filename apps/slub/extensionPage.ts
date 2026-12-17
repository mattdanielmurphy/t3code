import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  SNAP_SHOT_ACCESSIBLE_TEXT_MAX_CHARS,
  SnapShotSource,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import {
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  type PersistedComposerImageAttachment,
  composerTargetKey,
  useComposerDraftStore,
} from "../web/src/composerDraftStore";
import { readComposerImageBytes } from "../web/src/components/chat/composerAttachmentFiles";
import { randomUUID } from "../web/src/lib/utils";
import { extensionMessage, postToExtension } from "./extensionFrame";

/**
 * The Chrome tab beside the Slub sidebar, attached as a removable SnapShot image: a screenshot
 * plus title, address, selection and visible text, which agents read as untrusted window data.
 */
export type ExtensionPage = {
  readonly tabId: number;
  readonly url: string;
  readonly title: string;
  /** Tab and address: the same page in another tab, or after navigating, is a new page. */
  readonly key: string;
  readonly loading: boolean;
};

export type ExtensionCapture = ExtensionPage & {
  readonly capturedAt: string;
  readonly dataUrl: string;
  readonly name: string;
  readonly appName: string;
  readonly windowTitle: string;
  readonly accessibleText: string;
};

const isSnapShotSource = Schema.is(SnapShotSource);
const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function parseExtensionPage(value: unknown): ExtensionPage | null {
  if (typeof value !== "object" || value === null) return null;
  const page = value as Record<string, unknown>;
  if (!Number.isInteger(page.tabId) || typeof page.url !== "string" || typeof page.key !== "string")
    return null;
  if (!/^https?:\/\//i.test(page.url)) return null;
  return {
    tabId: page.tabId as number,
    url: page.url,
    title: text(page.title, 1_000) || page.url,
    key: page.key,
    loading: page.loading === true,
  };
}

export function parseExtensionCapture(value: unknown): ExtensionCapture | null {
  const page = parseExtensionPage(value);
  if (page === null) return null;
  const capture = value as Record<string, unknown>;
  if (
    typeof capture.dataUrl !== "string" ||
    !/^data:image\/(jpeg|png);base64,/i.test(capture.dataUrl)
  )
    return null;
  const accessibleText = text(capture.accessibleText, SNAP_SHOT_ACCESSIBLE_TEXT_MAX_CHARS);
  const capturedAt =
    typeof capture.capturedAt === "string" && !Number.isNaN(Date.parse(capture.capturedAt))
      ? new Date(capture.capturedAt).toISOString()
      : new Date().toISOString();
  return {
    ...page,
    capturedAt,
    dataUrl: capture.dataUrl,
    name: text(capture.name, 200).replace(/[^\w.-]+/g, "-") || "page.jpg",
    appName: text(capture.appName, 255) || "Chrome",
    windowTitle: text(capture.windowTitle, 1_000) || page.title,
    accessibleText: accessibleText || `URL: ${page.url}`,
  };
}

export function snapShotSourceForCapture(capture: ExtensionCapture): SnapShotSource | null {
  const source = {
    kind: "snap-shot" as const,
    capturedAt: capture.capturedAt,
    appName: capture.appName,
    windowTitle: capture.windowTitle,
    accessibleText: capture.accessibleText,
  };
  return isSnapShotSource(source) ? source : null;
}

// The current page, shared by the attacher and the toolbar button.
let currentPage: ExtensionPage | null = null;
const listeners = new Set<() => void>();
export const extensionPageStore = {
  get: () => currentPage,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  set(page: ExtensionPage | null) {
    if (page?.key === currentPage?.key && page?.loading === currentPage?.loading) return;
    currentPage = page;
    for (const listener of listeners) listener();
  },
};

// Pages already offered to each composer, so a sent or removed page never comes back by itself.
// Session storage keeps that across reloads of the panel, not across Chrome sessions.
const SEEN_KEY = "slub:extension-page-seen";
const SEEN_LIMIT = 300;
function readSeen(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}
const seen = new Set(readSeen());
function markSeen(entry: string) {
  seen.delete(entry);
  seen.add(entry);
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-SEEN_LIMIT)));
  } catch {
    // Storage full or unavailable: this panel still remembers until it reloads.
  }
}

/** A draft that became a thread keeps the pages it was offered, so its first send is not repeated. */
export function carryOfferedPages(fromKey: string, toKey: string) {
  for (const entry of Array.from(seen)) {
    if (entry.startsWith(`${fromKey}|`)) markSeen(`${toKey}|${entry.slice(fromKey.length + 1)}`);
  }
  const attached = attachedByTarget.get(fromKey);
  if (attached) attachedByTarget.set(toKey, attached);
}

export function wasOffered(target: ComposerThreadTarget, page: ExtensionPage): boolean {
  return seen.has(`${composerTargetKey(target)}|${page.key}`);
}

const pendingCaptures = new Map<string, (capture: ExtensionCapture | null) => void>();
const CAPTURE_TIMEOUT_MS = 8_000;

function requestCapture(): Promise<ExtensionCapture | null> {
  const requestId = randomUUID();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pendingCaptures.delete(requestId);
      resolve(null);
    }, CAPTURE_TIMEOUT_MS);
    pendingCaptures.set(requestId, (capture) => {
      window.clearTimeout(timer);
      pendingCaptures.delete(requestId);
      resolve(capture);
    });
    if (!postToExtension({ type: "page-capture", requestId }))
      pendingCaptures.get(requestId)?.(null);
  });
}

/** Handles one message from the panel. Returns true when it was the panel's. */
export function receiveExtensionMessage(event: MessageEvent): boolean {
  const message = extensionMessage(event);
  if (message === null) return false;
  if (message.type === "page") extensionPageStore.set(parseExtensionPage(message.page));
  if (message.type === "page-capture" && typeof message.requestId === "string") {
    pendingCaptures.get(message.requestId)?.(parseExtensionCapture(message.capture));
  }
  return true;
}

async function captureAttachment(capture: ExtensionCapture) {
  const source = snapShotSourceForCapture(capture);
  if (source === null) return null;
  const { compressImageToByteLimit, dataUrlToFile, readFileAsDataUrl } =
    await import("../web/src/lib/imageCompression");
  const mimeType = capture.dataUrl.slice(5, capture.dataUrl.indexOf(";"));
  const original = dataUrlToFile(capture.dataUrl, capture.name, mimeType);
  const compressed = await compressImageToByteLimit(original, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
  if (!compressed.ok) return null;
  const file = compressed.file;
  await readComposerImageBytes(file);
  const dataUrl = compressed.recompressed ? await readFileAsDataUrl(file) : capture.dataUrl;
  const id = randomUUID();
  const image: ComposerImageAttachment = {
    type: "image",
    id,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: dataUrl,
    file,
    source,
  };
  const persisted: PersistedComposerImageAttachment = {
    id,
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    dataUrl,
    source,
  };
  return { image, persisted };
}

// The page this sidebar last attached to each composer, while it may still be waiting unsent.
const attachedByTarget = new Map<string, { readonly pageKey: string; readonly imageId: string }>();

export type AttachResult = "attached" | "offered" | "no-page" | "failed" | "full" | "same";

/**
 * Attaches the page showing in Chrome to a composer. Automatic attaches happen once per page and
 * composer, and replace this sidebar's earlier page if it is still unsent. A forced attach (the
 * toolbar button) always adds the page again.
 */
export async function attachExtensionPage(
  target: ComposerThreadTarget,
  options: { readonly force?: boolean } = {},
): Promise<AttachResult> {
  const page = currentPage;
  if (page === null) return "no-page";
  const targetKey = composerTargetKey(target);
  if (!options.force) {
    if (page.loading) return "no-page";
    if (seen.has(`${targetKey}|${page.key}`)) return "offered";
  }
  markSeen(`${targetKey}|${page.key}`);
  const capture = await requestCapture();
  if (capture === null) return "failed";
  // The tab can change during the capture: what was captured is what counts as offered.
  markSeen(`${targetKey}|${capture.key}`);
  const attachment = await captureAttachment(capture);
  if (attachment === null) return "failed";
  const store = useComposerDraftStore.getState();
  const previous = attachedByTarget.get(targetKey);
  if (
    !options.force &&
    previous !== undefined &&
    store.getComposerDraft(target)?.images.some((image) => image.id === previous.imageId)
  ) {
    store.removeImage(target, previous.imageId);
  }
  if (!store.addImage(target, attachment.image)) {
    // Refused: either the draft is full, or the very same screenshot is already in it.
    const count = store.getComposerDraft(target)?.images.length ?? 0;
    return count >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS ? "full" : "same";
  }
  await store.appendPersistedAttachments(target, [attachment.image], [attachment.persisted]);
  attachedByTarget.set(targetKey, { pageKey: capture.key, imageId: attachment.image.id });
  return "attached";
}
