// @effect-diagnostics nodeBuiltinImport:off -- Checks upstream source and built-output policy.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import {
  functionalBranding,
  preservedNames,
  remainingBranding,
  renameCatalog,
  renameDisplayText,
  renameSource,
  transformBranding,
} from "../scripts/branding.ts";
import { repo } from "../scripts/paths.ts";

it("renames visible text and injected agent context without changing functional names", () => {
  expect(
    renameSource(
      "[T3 Code: hello] T3 Code (Beta) T3 Code (Alpha) T3 Code (Dev) T3 server",
      "apps/server/src/example.ts",
    ),
  ).toBe("[Slub Code: hello] Slub Code (Beta) Slub Code (Alpha) Slub Code (Dev) Slub server");
  for (const name of [
    ...preservedNames,
    "@t3tools/contracts",
    "~/.t3",
    "t3_feedback",
    "T3-INSIGHT",
    "dev.t3code.app",
    "Add-Type -Namespace T3 -Name Env",
  ])
    expect(renameDisplayText(name)).toBe(name);
  expect(renameDisplayText("T3 Desktop für automatische Rückkehr verwenden")).toBe(
    "Slub Desktop für automatische Rückkehr verwenden",
  );
  expect(renameDisplayText("T3의 서버")).toBe("Slub의 서버");
  expect(renameDisplayText(String.raw`List\nListing\nListed\nT3 threads`)).toBe(
    String.raw`List\nListing\nListed\nSlub threads`,
  );
  expect(renameDisplayText("T3\n Connect")).toBe("Slub account");
  expect(renameDisplayText("Sign in to T3 Connect")).toBe("Sign in to your Slub account");
  expect(renameSource('$context: "a T3 Code server to pick"', "apps/web/src/example.ts")).toBe(
    '$context: "a T3 Code server to pick"',
  );
});

it("preserves exact legacy directory lookups and rejects unexpected functional matches", () => {
  for (const file of new Set(functionalBranding.map((entry) => entry.file))) {
    const source = NodeFS.readFileSync(NodePath.resolve(repo, file), "utf8");
    expect(renameSource(source, file)).toBe(source);
    expect(() => renameSource(source + '\nconst directory = "T3 Code (Beta)";', file)).toThrow(
      /functional context/,
    );
    expect(() => renameSource(source.replace("T3 Code (Alpha)", "T3 Code (Beta)"), file)).toThrow(
      /allowlist needs review/,
    );
  }
  for (const source of [
    'join(home, "T3 Code")',
    'NodePath.join(\n home,\n "T3 Code"\n)',
    '"/Applications/T3 Code.app"',
    '"T3 Code/data"',
  ])
    expect(() => renameSource(source, "apps/server/src/example.ts")).toThrow(/functional context/);
});

it("renames every web and desktop translation catalog and adds usable GT hash aliases", () => {
  for (const app of ["web", "desktop"]) {
    const dir = NodePath.resolve(repo, `apps/${app}/src/i18n/translations`);
    for (const file of NodeFS.readdirSync(dir)) {
      const result = transformBranding(
        NodeFS.readFileSync(NodePath.join(dir, file), "utf8"),
        NodePath.join(dir, file),
      );
      expect(result).toBeDefined();
      expect(result).not.toContain("T3 Code");
    }
  }
  // This is an existing ICU key, including an interpolation variable.
  const result = JSON.parse(
    renameCatalog('{"b5899546709c27ef":"{organization} gère T3 Code."}', {
      b5899546709c27ef: "{organization} manages T3 Code updates.",
    }),
  ) as Record<string, string>;
  expect(Object.values(result)).toEqual([
    "{organization} gère Slub Code.",
    "{organization} gère Slub Code.",
  ]);
});

it("limits transforms to repo-owned modules and rejects unreviewed built output", () => {
  expect(transformBranding('"T3 Code"', "/elsewhere/vendor.js")).toBeUndefined();
  expect(
    transformBranding(
      '"T3 Code"',
      NodePath.resolve(repo, "apps/server/node_modules/example/index.js"),
    ),
  ).toBeUndefined();
  expect(
    remainingBranding('legacy: "T3 Code (Alpha)"', "apps/desktop/dist-electron/main.cjs"),
  ).toEqual([]);
  expect(remainingBranding('title: "T3 Code"', "apps/desktop/dist-electron/main.cjs")).toHaveLength(
    1,
  );
  expect(
    remainingBranding('title: "T3 Code (Alpha)"', "apps/desktop/dist-electron/main.cjs"),
  ).toHaveLength(1);
  expect(remainingBranding('legacy: "T3 Code (Alpha)"', "apps/server/dist/index.mjs")).toHaveLength(
    1,
  );
});
