// @effect-diagnostics nodeBuiltinImport:off -- Verify actual candidate sources, including staged changes.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { repo } from "../scripts/paths";
import { expect, it } from "vite-plus/test";
import {
  type TreeReader,
  classify,
  deterministicCheck,
  exportsName,
  parseJudgements,
  renderReport,
} from "../scripts/audit";
import { type Feature, featureImports, features } from "../scripts/features";
import type { Override } from "../scripts/overlay";

const feature: Feature = {
  id: "demo",
  name: "Demo feature",
  summary: "Demo.",
  area: "Demo area",
  files: [],
  upstream: ["a.ts", "b.ts"],
  keywords: ["demo"],
};
const entries: Override[] = [
  { upstream: "a.ts", blob: "a1", reason: "Edit", edits: [{ before: "old", after: "new" }] },
  { upstream: "b.ts", blob: "b1", reason: "Replace", replacement: "overrides/b.ts" },
];

function tree(files: Record<string, Record<string, [blob: string, text: string]>>): TreeReader {
  return {
    blob: (rev, path) => files[rev]?.[path]?.[0] ?? null,
    show: (rev, path) => files[rev]?.[path]?.[1] ?? null,
  };
}

const pinTree = {
  "a.ts": ["a1", "x old y"],
  "b.ts": ["b1", "b"],
  "dep.ts": ["d1", "export const used = 1;"],
} as const;

it("calls a feature safe when nothing it depends on changed", () => {
  const checks = deterministicCheck({
    feature,
    entries,
    imports: [{ target: "dep.ts", names: ["used"], importers: [] }],
    tree: tree({ pin: { ...pinTree }, next: { ...pinTree } } as never),
    pin: "pin",
    target: "next",
  });
  expect(checks).toEqual({ breaks: [], review: [] });
  expect(classify(feature, checks, []).verdict).toBe("safe");
});

it("flags edits that no longer apply, replaced files that changed and lost exports", () => {
  const checks = deterministicCheck({
    feature,
    entries,
    imports: [{ target: "dep.ts", names: ["used"], importers: [] }],
    tree: tree({
      pin: { ...pinTree },
      next: {
        "a.ts": ["a2", "renamed"],
        "b.ts": ["b2", "b changed"],
        "dep.ts": ["d2", "export const other = 1;"],
      },
    } as never),
    pin: "pin",
    target: "next",
  });
  expect(checks.breaks).toHaveLength(3);
  expect(checks.breaks[0]).toContain("Edit 1 of 1 in `a.ts` no longer applies");
  expect(checks.breaks[1]).toContain("replaces wholesale");
  expect(checks.breaks[2]).toContain("`used`");
  const result = classify(feature, checks, []);
  expect(result).toMatchObject({ verdict: "conflict", severity: "breaks" });
});

it("asks for review when edited files or imports changed but still fit", () => {
  const checks = deterministicCheck({
    feature,
    entries,
    imports: [{ target: "dep.ts", names: ["used"], importers: [] }],
    tree: tree({
      pin: { ...pinTree },
      next: {
        ...pinTree,
        "a.ts": ["a2", "z old z"],
        "dep.ts": ["d2", "export { type used, more }"],
      },
    } as never),
    pin: "pin",
    target: "next",
  });
  expect(checks.breaks).toEqual([]);
  expect(checks.review).toHaveLength(2);
  expect(classify(feature, checks, []).severity).toBe("review");
});

it("turns a judged duplicate into a decision line", () => {
  const [judgement] = parseJudgements(
    'Here: {"features":[{"id":"demo","overlap":"duplicate","evidence":["#1 add demo"],"why":"T3 added demo.","recommend":"take T3\'s","recommendWhy":"Theirs covers ours."}]}',
  );
  const result = classify(feature, { breaks: [], review: [] }, ["abc #1 add demo"], judgement);
  expect(result.verdict).toBe("duplicate");
  const report = renderReport({
    pin: "v1",
    target: "v2",
    date: "2026-11-28",
    commitCount: 1,
    releases: ["v2"],
    results: [result],
    judge: "claude",
  });
  expect(report).toContain(
    "**Decision:** keep ours / take T3's. Suggested: take T3's, because theirs covers ours.",
  );
  expect(report).toContain("1 duplicate, 0 conflict");
});

it("checks dependent edits sequentially and reports an unjudged duplicate review honestly", () => {
  const checks = deterministicCheck({
    feature,
    entries: [
      {
        ...entries[0]!,
        edits: [
          { before: "old", after: "middle" },
          { before: "middle", after: "new" },
        ],
      },
    ],
    imports: [],
    tree: tree({ pin: { ...pinTree }, next: { ...pinTree } } as never),
    pin: "pin",
    target: "next",
  });
  expect(checks.breaks).toEqual([]);
  const report = renderReport({
    pin: "a",
    target: "b",
    date: "today",
    commitCount: 1,
    releases: [],
    results: [],
    judge: "skipped",
  });
  expect(report).toContain("Duplicate review pending");
  expect(report).not.toContain("shipped nothing");
});

it("finds every name Slub imports in the integrated fork (including Slub-only modules)", () => {
  const candidate: TreeReader = {
    blob: () => null,
    show: (_, path) => {
      const file = NodePath.resolve(repo, path);
      return NodeFS.existsSync(file) && NodeFS.statSync(file).isFile()
        ? NodeFS.readFileSync(file, "utf8")
        : null;
    },
  };
  const missing = features.flatMap((item) =>
    featureImports(item).flatMap((dep) =>
      dep.names
        .filter((name) => !exportsName(candidate, "candidate", dep.target, name))
        .map((name) => `${dep.target}: ${name}`),
    ),
  );
  expect(missing).toEqual([]);
});
