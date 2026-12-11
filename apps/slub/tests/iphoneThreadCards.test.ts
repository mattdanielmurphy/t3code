// @effect-diagnostics nodeBuiltinImport:off -- Read the checked mobile override without booting Expo.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";
import manifest from "../overrides.json" with { type: "json" };
import { applyEdits } from "../scripts/overlay";

it("keeps the iPhone home list spacious for threads and drafts", () => {
  const path = "apps/mobile/src/features/threads/thread-list-v2-items.tsx";
  const entry = manifest.overrides.find((override) => override.upstream === path);
  if (!entry) throw new Error("Missing iPhone thread list override");

  const source = NodeFS.readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  const screen = applyEdits(source, entry);
  const [, minimumHeight] =
    screen.match(/IPHONE_CARD_CONTENT_CLASS_NAME = "min-h-\[(\d+)px\]/) ?? [];

  expect(Number(minimumHeight)).toBeGreaterThanOrEqual(90);
  expect(screen.match(/phoneCard\s*\? IPHONE_CARD_CONTENT_CLASS_NAME/g)).toHaveLength(3);
  expect(screen).toContain("numberOfLines={phoneCard ? 2 : 1}");
  expect(screen).toContain("IPHONE_CARD_PROJECT_ICON_SIZE = 48");
  expect(screen.match(/phoneCard\s*\? IPHONE_CARD_PROJECT_ICON_SIZE/g)).toHaveLength(2);
  expect(screen.match(/= phoneCard && projectIcon \? \(\s*<View/g)).toHaveLength(2);
});
