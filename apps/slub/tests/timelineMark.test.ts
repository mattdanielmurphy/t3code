// @effect-diagnostics nodeBuiltinImport:off -- Reads upstream chat sources from disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { overrides } from "../scripts/features";
import { applyEdits } from "../scripts/overlay.ts";
import { repo } from "../scripts/paths.ts";

const CHAT = "apps/web/src/components/chat";

function overlaid(upstream: string) {
  const source = NodeFS.readFileSync(NodePath.resolve(repo, upstream), "utf8");
  const entry = overrides.find((item) => item.upstream === upstream);
  return entry?.edits ? applyEdits(source, entry) : source;
}

it("keeps the Slub mark out of every chat timeline row", () => {
  const files = NodeFS.readdirSync(NodePath.resolve(repo, CHAT), { recursive: true })
    .map((name) => `${CHAT}/${String(name)}`)
    .filter((file) => /\.tsx?$/.test(file));
  expect(files).toContain(`${CHAT}/TimelineToolActivityIcon.tsx`);
  expect(files.filter((file) => overlaid(file).includes("T3Wordmark"))).toEqual([]);
});

it("draws the app's own tools with the plain tool icon", () => {
  expect(overlaid(`${CHAT}/TimelineToolActivityIcon.tsx`)).toContain(
    'case "t3-code":\n      return <WrenchIcon className={className} aria-hidden />;',
  );
});
