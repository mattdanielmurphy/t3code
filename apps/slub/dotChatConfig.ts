export const DOT_CHAT_ACTION = "slub.dot.open";
export const DOT_CHAT_TAB = "slub-dot";
export const DOT_CHAT_ACCELERATOR = "CmdOrCtrl+Shift+Y";
export const DOT_CHAT_TITLE = "Hootie";
export const DOT_CHAT_PATH = "/hootie";
export const DOT_CHAT_URL = "https://chatgpt.com/dots";

export function isDotChatShortcut(
  input: { key: string; shift: boolean; alt: boolean; meta: boolean; control: boolean },
  platform: string,
): boolean {
  const mod = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
  return mod && input.shift && !input.alt && input.key.toLowerCase() === "y";
}
