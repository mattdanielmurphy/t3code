import { expect, it } from "vite-plus/test";
import {
  type TreeReader,
  classify,
  deterministicCheck,
  exportsName,
  gitTree,
  parseJudgements,
  pickTarget,
  renderReport,
} from "../scripts/audit";
import { type Feature, featureImports, features } from "../scripts/features";
import type { Override } from "../scripts/overlay";
import manifest from "../overrides.json" with { type: "json" };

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

it("targets the newest stable tag, or the newest prerelease when no stable is newer", () => {
  expect(pickTarget("v0.1.13", ["v0.1.13", "v0.1.14"], "v0.1.15-nightly.1")).toEqual({
    target: "v0.1.14",
  });
  expect(pickTarget("v0.1.13", ["v0.1.13", "v0.1.12"], "v0.1.14-nightly.1")).toMatchObject({
    target: "v0.1.14-nightly.1",
  });
});

it("finds every name Slub imports at the pinned tag (no false conflicts)", () => {
  const missing = features.flatMap((item) =>
    featureImports(item).flatMap((dep) =>
      dep.names
        .filter((name) => !exportsName(gitTree, manifest.baseTag, dep.target, name))
        .map((name) => `${dep.target}: ${name}`),
    ),
  );
  expect(missing).toEqual([]);
});
