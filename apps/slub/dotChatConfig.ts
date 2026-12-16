export const DOT_CHAT_ACTION = "slub.dot.open";
export const DOT_CHAT_TAB = "slub-dot";
// The menu accelerator, browser shortcut and tooltip describe one fixed desktop command.
export const DOT_CHAT_SHORTCUT = {
  key: "y",
  modKey: true,
  shiftKey: true,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
} as const;
export const DOT_CHAT_ACCELERATOR = `CmdOrCtrl+Shift+${DOT_CHAT_SHORTCUT.key.toUpperCase()}`;
export const DOT_CHAT_TITLE = "Hootie";
export const DOT_CHAT_PATH = "/hootie";
export const DOT_CHAT_URL = "https://chatgpt.com/dots";

export function isDotChatShortcut(
  input: { key: string; shift: boolean; alt: boolean; meta: boolean; control: boolean },
  platform: string,
): boolean {
  const mod = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
  return (
    mod &&
    input.shift === DOT_CHAT_SHORTCUT.shiftKey &&
    input.alt === DOT_CHAT_SHORTCUT.altKey &&
    input.key.toLowerCase() === DOT_CHAT_SHORTCUT.key
  );
}
