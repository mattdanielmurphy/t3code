import type { ScopedThreadRef } from "@t3tools/contracts";
import { speakableText } from "@t3tools/client-runtime/read-aloud";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import {
  SPEECHIFY_READER_URL,
  SPEECHIFY_READER_WAIT_MS,
  speechifyReaderScript,
  type SpeechifyReaderResult,
} from "@t3tools/client-runtime/speechify-reader";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { rightPanelHostRef } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";
import { stopReadAloud } from "~/readAloud";

import { openUrlInPreview } from "./openFileInPreview";

function waitForReader(
  threadRef: ScopedThreadRef,
  tabId: string,
): Promise<HTMLElementTagNameMap["webview"] | null> {
  return new Promise((resolve) => {
    const thread = CSS.escape(scopedThreadKey(threadRef));
    const selector = `webview[data-preview-thread="${thread}"][data-preview-server-tab="${CSS.escape(tabId)}"]`;
    let target: HTMLElementTagNameMap["webview"] | null = null;
    const finish = (webview: HTMLElementTagNameMap["webview"] | null) => {
      clearTimeout(timeout);
      observer.disconnect();
      target?.removeEventListener("dom-ready", domReady);
      resolve(webview);
    };
    const domReady = () => finish(target);
    const inspect = () => {
      const webview = document.querySelector<HTMLElementTagNameMap["webview"]>(selector);
      if (!webview || target === webview) return;
      target?.removeEventListener("dom-ready", domReady);
      target = webview;
      target.addEventListener("dom-ready", domReady);
    };
    const observer = new MutationObserver(inspect);
    const timeout = setTimeout(() => finish(null), SPEECHIFY_READER_WAIT_MS);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    inspect();
  });
}

export async function playSpeechifyReader(
  threadRef: ScopedThreadRef,
  markdown: string,
): Promise<SpeechifyReaderResult> {
  const text = speakableText(markdown);
  if (!text) return "unavailable";
  stopReadAloud();
  const hostRef = rightPanelHostRef(threadRef);
  let reader: ReturnType<typeof waitForReader> | undefined;
  const result = await openUrlInPreview({
    threadRef,
    url: SPEECHIFY_READER_URL,
    runtime: "desktop",
    openPreview: async (input) => {
      const opened = await runAtomCommand(appAtomRegistry, previewEnvironment.open, input);
      if (opened._tag === "Success") {
        reader = waitForReader(hostRef, opened.value.tabId);
      }
      return opened;
    },
  });
  if (result._tag !== "Success" || !reader) return "unavailable";
  const webview = await reader;
  if (!webview?.isConnected) return "unavailable";
  try {
    const result = await webview.executeJavaScript(speechifyReaderScript(text), true);
    return result === "ready" ? "ready" : "unavailable";
  } catch {
    return "unavailable";
  }
}
