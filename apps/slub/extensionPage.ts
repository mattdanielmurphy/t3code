import type { OrchestrationMessageContext } from "@t3tools/contracts";

import { extensionMessage, extensionParentOrigin } from "./extensionFrame";

type ExtensionPage = { readonly title: string; readonly url: string };
type ExtensionTools = { readonly cli: string; readonly host: string };
type MicPermission = "granted" | "prompt" | "denied";

let page: ExtensionPage | null = null;
let tools: ExtensionTools | null = null;
let pageExcluded = false;
let mic: MicPermission = "prompt";
const micReadyListeners = new Set<() => void>();

const singleLine = (value: string, max: number) =>
  value
    .replace(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, max);

function parsePage(value: unknown): ExtensionPage | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("url" in value) ||
    typeof value.url !== "string" ||
    !/^https?:\/\//i.test(value.url)
  )
    return null;
  const url = singleLine(value.url, 2_000);
  const title =
    "title" in value && typeof value.title === "string" ? singleLine(value.title, 240) : "";
  return { url, title };
}

function parseTools(value: unknown): ExtensionTools | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("connected" in value) ||
    value.connected !== true ||
    !("cli" in value) ||
    typeof value.cli !== "string" ||
    !value.cli.startsWith("/") ||
    value.cli.length > 512 ||
    /[\p{Cc}\p{Cf}]/u.test(value.cli) ||
    !("host" in value) ||
    typeof value.host !== "string" ||
    !/^[a-z0-9_.-]{1,255}$/i.test(value.host)
  )
    return null;
  return { cli: value.cli, host: value.host };
}

export function receiveExtensionMessage(event: MessageEvent): void {
  const message = extensionMessage(event);
  if (message?.type === "page") {
    pageExcluded = message.pageExcluded === true;
    page = parsePage(message.page);
    tools = parseTools(message.tools);
    if (message.mic === "granted" || message.mic === "prompt" || message.mic === "denied") {
      mic = message.mic;
    }
  } else if (message?.type === "mic-ready") {
    mic = "granted";
    for (const listener of micReadyListeners) listener();
  }
}

export function extensionMicNeedsPermission(): boolean {
  return extensionParentOrigin() !== null && mic !== "granted";
}

export function onExtensionMicReady(listener: () => void): () => void {
  micReadyListeners.add(listener);
  return () => micReadyListeners.delete(listener);
}

function commandPath(path: string): string {
  if (!/^[a-z0-9_./-]+$/i.test(path)) return "'" + path.replaceAll("'", "'\\''") + "'";
  return path.replace(/^\/Users\/[^/]+\//, "~/");
}

/** Sample the frame state once when this turn enters the web command, after any typing hold. */
export function prepareExtensionTurn<
  T extends { readonly message: { readonly context?: OrchestrationMessageContext | undefined } },
>(input: T): T {
  if (extensionParentOrigin() === null || pageExcluded) return input;
  const opening = "Sent from the Slub sidebar in Chrome.";
  const tab = page
    ? `At send time: ${page.title || "Untitled"} — ${page.url} (may have changed).`
    : "The current tab is not a web page the tools can use.";
  const cli = tools && commandPath(tools.cli);
  const guidance =
    tools && cli
      ? `You have live access to the user's current Chrome tab: commands act on whatever tab is active when you run them, so re-read after the user scrolls or switches tabs. On ${tools.host}: \`${cli} current\`, \`${cli} read\`, \`${cli} scroll down|up|top|bottom|'<selector>'\`, \`${cli} click '<selector>'\`, \`${cli} eval '<JavaScript>'\` (DOM; --main for page variables); \`${cli} --help\` for more.`
      : "Browser tools are not connected. The user can fix this from the bar at the bottom of the Slub sidebar.";
  return {
    ...input,
    message: {
      ...input.message,
      context: {
        version: 1,
        records: [],
        ...input.message.context,
        slubExtensionTab: [opening, guidance, tab].join(" "),
      },
    },
  };
}
