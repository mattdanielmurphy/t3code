import * as NodeVM from "node:vm";
import { expect, it, vi } from "vite-plus/test";
import { speechifyReaderScript } from "./speechifyReader.ts";

it.each([false, true])("sends text only to a new Speechify item (compact: %s)", async (compact) => {
  const text = 'Read "this" aloud.\nThen read this: `document.body`.';
  const location = { origin: "https://app.speechify.com", pathname: "/" };
  const editor = { isConnected: true, innerText: "", focus: vi.fn(), getClientRects: () => [1] };
  let showEditor = false;
  let showAddMenu = false;
  const play = vi.fn();
  const button = (innerText: string, click: () => void) => ({
    innerText,
    click,
    getClientRects: () => [1],
    getAttribute: () => null,
  });
  const add = button("Add", () => {
    showAddMenu = true;
  });
  const paste = button(compact ? "Type or Paste Text" : "Paste Text", () => {
    showEditor = true;
  });
  const done = button("Done", () => {
    location.pathname = "/item/test";
  });
  const player = button("Play", play);
  const insertText = vi.fn(() => true);
  const find = vi.fn((selector: string) => {
    if (selector !== "button") return showEditor ? [editor] : [];
    return [compact && !showAddMenu ? add : paste, done, player];
  });
  const window = {
    get top() {
      return window;
    },
  };
  const context = {
    window,
    location,
    document: { querySelectorAll: find, execCommand: insertText },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    setTimeout,
    clearTimeout,
  };
  const script = speechifyReaderScript(text);

  await expect(NodeVM.runInNewContext(script, context)).resolves.toBe("ready");
  expect(insertText).toHaveBeenCalledExactlyOnceWith("insertText", false, text);
  expect(play).toHaveBeenCalledOnce();

  await expect(NodeVM.runInNewContext(script, context)).resolves.toBe("unavailable");
  expect(insertText).toHaveBeenCalledOnce();

  find.mockClear();
  location.origin = "https://example.invalid";
  await expect(NodeVM.runInNewContext(script, context)).resolves.toBe("unavailable");
  expect(find).not.toHaveBeenCalled();
});
