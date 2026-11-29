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
