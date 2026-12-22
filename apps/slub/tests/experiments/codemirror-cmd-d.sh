#!/bin/sh
# Opt in with sh apps/slub/tests/experiments/codemirror-cmd-d.sh. Never imported by Slub.
set -eu
cd "$(dirname "$0")/../../../.."
mkdir -p tmp
scratch=$(mktemp -d "$PWD/tmp/codemirror-cmd-d.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
(
  cd "$scratch"
  printf '%s\n' '{"private":true,"workspaces":[]}' > package.json
  bun add --exact --ignore-scripts @codemirror/state@6.7.6 @codemirror/view@6.44.3 \
    @codemirror/commands@6.11.2 @codemirror/search@6.7.3
  cat > editor.js <<'JS'
import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { history, historyKeymap } from "@codemirror/commands";
import { selectNextOccurrence } from "@codemirror/search";

const editor = new EditorView({
  parent: document.body,
  doc: "let item = 1;\nuse(item, item);",
  selection: { anchor: 6 },
  extensions: [
    EditorState.allowMultipleSelections.of(true),
    drawSelection(),
    history(),
    keymap.of([{ key: "Mod-d", run: selectNextOccurrence, preventDefault: true }, ...historyKeymap]),
  ],
});
editor.focus();
window.unhandled = 0;
document.addEventListener("keydown", (event) => {
  if (event.key === "d" && !event.defaultPrevented) window.unhandled++;
});
window.snapshot = () => ({
  text: editor.state.doc.toString(),
  ranges: editor.state.selection.ranges.map(({ from, to }) => [from, to]),
});
JS
  bun build editor.js --target=browser --format=iife --outfile=editor.bundle.js
)

# Use the existing web test browser without starting the app or connecting to a server.
cd apps/web
EDITOR_FIXTURE="$scratch/editor.bundle.js" bun - <<'JS'
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body><input></body>");
  await page.addScriptTag({ path: process.env.EDITOR_FIXTURE });
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  const snapshot = () => page.evaluate(() => window.snapshot());
  const original = await snapshot();
  assert.deepEqual(original.ranges, [[6, 6]]);
  const matches = [[4, 8], [18, 22], [24, 28]];
  for (const count of [1, 2, 3, 3]) {
    await page.keyboard.press(mod + "+d");
    assert.deepEqual((await snapshot()).ranges, matches.slice(0, count));
  }
  assert.equal(await page.evaluate(() => window.unhandled), 0);
  await page.keyboard.type("row");
  assert.deepEqual(await snapshot(), {
    text: "let row = 1;\nuse(row, row);",
    ranges: [[7, 7], [20, 20], [25, 25]],
  });
  await page.keyboard.press(mod + "+z");
  assert.deepEqual(await snapshot(), { text: original.text, ranges: matches });
  await page.locator("input").focus();
  await page.keyboard.press(mod + "+d");
  assert.equal(await page.evaluate(() => window.unhandled), 1);
  assert.deepEqual(await snapshot(), { text: original.text, ranges: matches });
  console.log(mod + "+D selected three occurrences, typed at three cursors and undid in one step.");
} finally {
  await browser.close();
}
JS
