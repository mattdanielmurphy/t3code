export const SPEECHIFY_READER_URL = "https://app.speechify.com/";
export const SPEECHIFY_READER_WAIT_MS = 15_000;

export type SpeechifyReaderResult = "ready" | "unavailable";

export function speechifyReaderScript(text: string, mobile = false): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Selectors match controls on Speechify's site.
  return `(async () => {
    const origin = ${JSON.stringify(new URL(SPEECHIFY_READER_URL).origin)};
    const text = ${JSON.stringify(text)};
    const send = (result) => {
      ${mobile ? 'window.ReactNativeWebView?.postMessage("speechify-reader:" + result);' : ""}
      return result;
    };
    if (location.origin !== origin || window.top !== window) return "unavailable";
    const waitFor = (read) => new Promise((resolve) => {
      const observe = () => {
        const result = location.origin === origin ? read() : null;
        if (!result) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve(result);
      };
      const observer = new MutationObserver(observe);
      const timeout = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, ${SPEECHIFY_READER_WAIT_MS});
      observer.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, characterData: true,
      });
      observe();
    });
    const visible = (node) => node.getClientRects().length > 0;
    const button = (label) => Array.from(document.querySelectorAll("button")).find(
      (node) => visible(node) && !node.disabled &&
        (node.getAttribute("aria-label") ?? node.innerText).trim() === label,
    );
    const editorSelector = '[contenteditable="true"][role="textbox"]';
    const findEditor = () => Array.from(document.querySelectorAll(editorSelector)).find(visible);
    if (findEditor()) return send("unavailable");
    let open = await waitFor(() => button("Paste Text") ?? button("Add"));
    if (open && open === button("Add")) {
      open.click();
      open = await waitFor(() => button("Type or Paste Text"));
    }
    if (!open) return send("unavailable");
    open.click();
    const editor = await waitFor(findEditor);
    if (!editor || editor.innerText.trim() || !text.trim()) return send("unavailable");
    editor.focus();
    if (!document.execCommand("insertText", false, text)) return send("unavailable");
    const done = await waitFor(() => editor.isConnected && button("Done"));
    if (!done) return send("unavailable");
    done.click();
    const play = await waitFor(() => location.pathname.startsWith("/item/") && button("Play"));
    if (!play) return send("unavailable");
    play.click();
    return send("ready");
  })()`;
}
