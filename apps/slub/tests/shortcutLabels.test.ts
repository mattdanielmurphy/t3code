// @effect-diagnostics nodeBuiltinImport:off -- Scans Slub source files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { DOT_CHAT_ACCELERATOR, DOT_CHAT_SHORTCUT, isDotChatShortcut } from "../dotChatConfig";

// Shortcut labels must come from the user's keybindings (shortcutLabelForCommand), never literals.
const LITERAL_SHORTCUT = /["'`>](?:[⌘⌥⌃⇧]{1,4}[A-Z0-9↵]|(?:Ctrl|Alt|Cmd)\+[A-Za-z0-9])/;

describe("Slub shortcut labels", () => {
  it("has no hardcoded shortcut labels in Slub UI files", () => {
    const root = NodePath.join(import.meta.dirname, "..");
    const offenders = NodeFS.readdirSync(root)
      .filter((name) => name.endsWith(".tsx"))
      .flatMap((name) =>
        NodeFS.readFileSync(NodePath.join(root, name), "utf8")
          .split("\n")
          .flatMap((line, index) =>
            LITERAL_SHORTCUT.test(line) ? [`${name}:${index + 1}: ${line.trim()}`] : [],
          ),
      );
    expect(offenders).toEqual([]);
  });

  it("keeps the Hootie tooltip, Electron menu and browser shortcut in sync", () => {
    expect(parseKeybindingShortcut(DOT_CHAT_ACCELERATOR.replace("CmdOrCtrl", "mod"))).toEqual(
      DOT_CHAT_SHORTCUT,
    );
    for (const platform of ["darwin", "win32"]) {
      const input = {
        key: "Y",
        shift: true,
        alt: false,
        meta: platform === "darwin",
        control: platform !== "darwin",
      };
      expect(isDotChatShortcut(input, platform)).toBe(true);
      expect(isDotChatShortcut({ ...input, shift: false }, platform)).toBe(false);
      expect(isDotChatShortcut({ ...input, alt: true }, platform)).toBe(false);
    }
  });

  it("catches the old hardcoded Settle label", () => {
    expect(LITERAL_SHORTCUT.test('const shortcut = mac ? "⌘⌥S" : "Ctrl+Alt+S";')).toBe(true);
  });
});
