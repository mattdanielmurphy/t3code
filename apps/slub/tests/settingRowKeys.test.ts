// @effect-diagnostics nodeBuiltinImport:off -- reads upstream source files to check the table against them.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import rowKeys from "../settingRowKeys.json" with { type: "json" };
import { isKnownSettingKey } from "../voteSafety";

const SEARCH = NodePath.resolve(
  import.meta.dirname,
  "../../web/src/components/settings/settingsSearch.ts",
);

it("names only settings that exist", () => {
  const unknown = Object.entries(rowKeys).flatMap(([id, keys]) =>
    keys.filter((key) => !isKnownSettingKey(key)).map((key) => `${id}: ${key}`),
  );
  expect(unknown).toEqual([]);
});

it("names only rows that settings search knows", () => {
  const source = NodeFS.readFileSync(SEARCH, "utf8");
  const missing = Object.keys(rowKeys).filter((id) => !source.includes(`"${id}"`));
  expect(missing).toEqual([]);
});

it("covers every searchable row that writes one setting without declaring its keys", () => {
  const settingsDir = NodePath.resolve(import.meta.dirname, "../../web/src/components/settings");
  const keys: Readonly<Record<string, ReadonlyArray<string>>> = rowKeys;
  const missing = NodeFS.readdirSync(settingsDir)
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .flatMap((file) => {
      const source = NodeFS.readFileSync(NodePath.join(settingsDir, file), "utf8");
      return source
        .split(/<SettingsRow\b/)
        .slice(1)
        .flatMap((row) => {
          const id = /searchableSetting\("([^"]+)"\)/.exec(row.slice(0, 600))?.[1];
          if (id === undefined || row.slice(0, 600).includes("settingKeys") || id in keys)
            return [];
          const written = new Set(
            [...row.slice(0, 4000).matchAll(/updateSettings\(\{\s*(\w+)\s*:/g)].map(
              (match) => match[1],
            ),
          );
          return written.size === 1 ? [`${file}: ${id}`] : [];
        });
    });
  expect(missing).toEqual([]);
});
