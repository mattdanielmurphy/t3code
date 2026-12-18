// @effect-diagnostics nodeBuiltinImport:off -- Scans the overlay's own source files on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

// Slub output parked in ~/.Trash filled the disk (311 GB, 2026-12-17). Rebuildable output is deleted
// outright and the one rollback app lives in ~/.slub/rollback. A line may still name the Trash when
// marked `trash-guard: read-only`, or in tests when it points into a fixture's fake home (`f.home`).

const slub = NodePath.resolve(import.meta.dirname, "..");
const self = NodePath.relative(slub, import.meta.filename);
const TEXT = /\.(?:[cm]?[jt]sx?|sh|zsh|py|swift|json|plist|cjs|template)$/;
const OK_MARKER = "trash-guard: read-only";

function overlayFiles(): string[] {
  // Tracked and new (not ignored) files, so a script added in the same commit is checked too.
  const listed = NodeChildProcess.execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "."],
    { cwd: slub, encoding: "utf8" },
  );
  return listed
    .split("\0")
    .filter((file) => file && TEXT.test(file) && file !== self)
    .filter((file) => NodeFS.existsSync(NodePath.join(slub, file)));
}

/** Lines that would move, copy or write something into the macOS Trash. */
export function trashWrites(file: string, text: string): string[] {
  const shell = /\.(?:sh|zsh)$/.test(file);
  const test = file.startsWith("tests/");
  const found: string[] = [];
  text.split("\n").forEach((line, index) => {
    if (line.includes(OK_MARKER)) return;
    const code = shell ? line.replace(/(^|\s)#.*$/, "") : line;
    const namesTrash = /\.Trash\b/.test(code);
    // macOS 15's /usr/bin/trash, Electron's shell.trashItem and Finder's delete all reach the Trash.
    const trashCommand =
      (shell && /(^|[\s;&|(])(?:\/usr\/bin\/)?trash\s+[-"'$~/\w]/.test(code)) ||
      /["'](?:\/usr\/bin\/)?trash["']\s*[,)\]]/.test(code) ||
      /\btrashItem\s*\(/.test(code) ||
      /tell application "Finder" to delete/.test(code);
    if (test && namesTrash && !trashCommand && /\bf\.home\b/.test(code)) return;
    if (namesTrash || trashCommand) found.push(`${file}:${index + 1}: ${line.trim()}`);
  });
  return found;
}

it("no Slub script, stage or test parks output in the Trash", () => {
  const offenders = overlayFiles().flatMap((file) =>
    trashWrites(file, NodeFS.readFileSync(NodePath.join(slub, file), "utf8")),
  );
  expect(
    offenders,
    "Delete rebuildable output (fs.rm / rm -rf inside the build's own folder) instead of moving " +
      "it to ~/.Trash; keep a rollback copy in ~/.slub/rollback. Mark a line that only reads the " +
      `Trash with "${OK_MARKER}".`,
  ).toEqual([]);
});

it("catches the ways output used to reach the Trash", () => {
  const cases: [string, string][] = [
    ["scripts/package.ts", 'NodePath.join(NodeOS.homedir(), ".Trash", `slub-release-${name}`),'],
    ["scripts/switch-over.sh", 'TRASH="${SLUB_HOME:h}/.Trash"'],
    ["scripts/update.sh", "trap 'mv \"$WORK\" ~/.Trash/' EXIT"],
    ["tests/quotaLog.test.ts", 'await NodeFSP.rename(dir, NodePath.join(homedir(), ".Trash", n));'],
    ["overrides.json", '"after": "trap \'mv \\"$output\\" \\"$HOME/.Trash/\\"\' EXIT"'],
    ["scripts/clean.sh", 'trash "$OLD"'],
    ["scripts/clean.ts", 'spawnSync("trash", [old]);'],
    ["main.ts", "await shell.trashItem(old);"],
  ];
  for (const [file, line] of cases) expect(trashWrites(file, line), line).toHaveLength(1);
  const allowed: [string, string][] = [
    ["scripts/self-update.sh", `leftovers=( ~/.Trash/slub-*(N) ) # ${OK_MARKER}`],
    [
      "tests/selfUpdate.test.ts",
      'expect(NodeFS.existsSync(NodePath.join(f.home, ".Trash"))).toBe(false);',
    ],
    ["scripts/build.ts", "// Deleted outright, never parked in the Trash."],
    ["scripts/self-update.sh", "# never moves output to the trash; deletes it"],
  ];
  for (const [file, line] of allowed) expect(trashWrites(file, line), line).toEqual([]);
});
