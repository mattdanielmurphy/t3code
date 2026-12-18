// @effect-diagnostics nodeBuiltinImport:off -- Read-only git, gh and claude calls for a weekly report.
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import manifest from "../overrides.json" with { type: "json" };
import type { Override } from "./overlay.ts";
import {
  type Feature,
  type UpstreamImport,
  featureImports,
  features,
  overrides,
} from "./features.ts";
import { repo, slub } from "./paths.ts";
import { auditIdentity, blobs, mergePreview, resolveStable } from "./upgrade.ts";

/**
 * Upstream overlap check. Reports, for every Slub feature, whether T3 changes between the pin and a
 * target tag duplicate it, conflict with it, or leave it alone. It only reads: it never moves the
 * pin, merges, or edits a file outside the report it writes.
 */

/** Reads a file or blob id at a git revision; null when the path does not exist there. */
export type TreeReader = {
  blob: (rev: string, path: string) => string | null;
  show: (rev: string, path: string) => string | null;
};

export type Judgement = {
  id: string;
  overlap: "duplicate" | "clash" | "none";
  evidence: string[];
  why: string;
  recommend?: "keep ours" | "take T3's" | undefined;
  recommendWhy?: string | undefined;
};

export type FeatureResult = {
  feature: Feature;
  verdict: "duplicate" | "conflict" | "safe";
  severity?: "breaks" | "review" | undefined;
  breaks: string[];
  review: string[];
  related: string[];
  judgement?: Judgement | undefined;
};

const count = (source: string, needle: string) => source.split(needle).length - 1;

const DIRECT_EXPORT = (name: string) =>
  new RegExp(
    `export\\s+(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?(?:abstract\\s+)?(?:function\\*?|const|let|var|class|type|interface|enum|namespace)\\s+${name.replace(/\$/g, "\\$")}\\b`,
  );

/** Whether `name` is still exported from `path` at `rev`, following `export * from` re-exports. */
export function exportsName(
  tree: TreeReader,
  rev: string,
  path: string,
  name: string,
  depth = 0,
): boolean {
  const source = tree.show(rev, path);
  if (source === null || depth > 5) return false;
  if (name === "default") return /export\s+default\b|export\s*\{[^}]*\bdefault\b/.test(source);
  if (DIRECT_EXPORT(name).test(source)) return true;
  for (const match of source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g))
    if (
      match[1]!.split(",").some(
        (part) =>
          part
            .trim()
            .replace(/^type\s+/, "")
            .split(/\s+as\s+/)
            .pop()
            ?.trim() === name,
      )
    )
      return true;
  for (const match of source.matchAll(/export\s+\*\s+as\s+([\w$]+)\s+from/g))
    if (match[1] === name) return true;
  for (const match of source.matchAll(/export\s+\*\s+from\s+["']([^"']+)["']/g)) {
    const base = NodePath.posix.join(NodePath.posix.dirname(path), match[1]!.replace(/\.js$/, ""));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`])
      if (tree.show(rev, candidate) !== null && exportsName(tree, rev, candidate, name, depth + 1))
        return true;
  }
  return false;
}

/** Git facts only: do the overrides still apply, and did files the feature depends on change? */
export function deterministicCheck(input: {
  feature: Feature;
  entries: readonly Override[];
  imports: readonly UpstreamImport[];
  tree: TreeReader;
  pin: string;
  target: string;
}): { breaks: string[]; review: string[] } {
  const { feature, tree, pin, target } = input;
  const breaks: string[] = [];
  const review: string[] = [];
  const changedEdited: string[] = [];
  for (const upstream of feature.upstream) {
    const entry = input.entries.find((item) => item.upstream === upstream);
    if (!entry) continue;
    const blob = tree.blob(target, upstream);
    if (blob === null) {
      breaks.push(`T3 deleted or moved \`${upstream}\`, which Slub overrides.`);
      continue;
    }
    if (entry.replacement) {
      if (blob !== entry.blob)
        breaks.push(
          `T3 changed \`${upstream}\`, which Slub replaces wholesale with \`${entry.replacement}\`; port T3's changes or they are silently dropped.`,
        );
      continue;
    }
    let source = tree.show(target, upstream) ?? "";
    const failed = (entry.edits ?? [])
      .map((edit, index) => {
        const found = count(source, edit.before);
        if (found === 1) source = source.replace(edit.before, () => edit.after);
        return { index, found };
      })
      .filter((item) => item.found !== 1);
    for (const item of failed)
      breaks.push(
        `Edit ${item.index + 1} of ${entry.edits!.length} in \`${upstream}\` no longer applies (its text appears ${item.found} times; it must appear once).`,
      );
    if (!failed.length && blob !== entry.blob) changedEdited.push(`\`${upstream}\``);
  }
  if (changedEdited.length)
    review.push(`T3 changed ${changedEdited.join(", ")}; Slub's exact edits still apply.`);
  const changedImports: string[] = [];
  for (const item of input.imports) {
    const before = tree.blob(pin, item.target);
    const after = tree.blob(target, item.target);
    if (after === null) {
      breaks.push(`Slub imports \`${item.target}\`, which T3 deleted or moved.`);
      continue;
    }
    if (before === after) continue;
    const missing = item.names.filter((name) => !exportsName(tree, target, item.target, name));
    if (missing.length)
      breaks.push(
        `Slub imports ${missing.map((name) => `\`${name}\``).join(", ")} from \`${item.target}\`, which T3 no longer exports.`,
      );
    else changedImports.push(`\`${item.target}\``);
  }
  if (changedImports.length)
    review.push(
      `Upstream code Slub imports changed, but every name Slub uses is still exported: ${changedImports.join(", ")}.`,
    );
  for (const path of feature.alsoTouches ?? []) {
    const before = tree.blob(pin, path);
    const after = tree.blob(target, path);
    if (after === null) breaks.push(`T3 deleted \`${path}\`, which the Slub build rewrites.`);
    else if (before !== after)
      review.push(`T3 changed \`${path}\`, which the Slub build rewrites.`);
  }
  return { breaks, review };
}

export function classify(
  feature: Feature,
  checks: { breaks: string[]; review: string[] },
  related: string[],
  judgement?: Judgement,
): FeatureResult {
  const review = [...checks.review];
  if (judgement?.overlap === "clash")
    review.push(
      `T3 changed the same behaviour: ${judgement.why} (${judgement.evidence.join("; ")})`,
    );
  const severity = checks.breaks.length ? "breaks" : review.length ? "review" : undefined;
  const verdict = judgement?.overlap === "duplicate" ? "duplicate" : severity ? "conflict" : "safe";
  return { feature, verdict, severity, breaks: checks.breaks, review, related, judgement };
}

/** The prompt for the one judgement git cannot make: did T3 ship the same capability? */
export function judgePrompt(input: {
  pin: string;
  target: string;
  items: { feature: Feature; related: string[] }[];
  commits: string[];
  notes: string[];
}) {
  const list = input.items
    .map(
      ({ feature, related }) =>
        `### ${feature.id}: ${feature.name}\n${feature.summary}\nUpstream area: ${feature.area}\nKeywords: ${feature.keywords.join(", ")}\nT3 commits touching its files or matching its keywords:\n${related.length ? related.map((line) => `- ${line}`).join("\n") : "- none"}`,
    )
    .join("\n\n");
  return `You audit an unofficial fork ("Slub") of the open-source app T3 Code before it moves its pin from ${input.pin} to ${input.target}.
For each Slub feature below, decide from T3's changes in that range:
- "duplicate": T3 now ships the same capability itself (both would run, or ours is now redundant).
- "clash": T3 changed the same user-facing behaviour in a different direction (for example made a different shortcut the default, changed the same prompt rule, or redesigned the same flow), without shipping our capability.
- "none": anything else, including ordinary bug fixes in the same files. Most features are "none"; only report what the evidence clearly shows.
For a duplicate, recommend "keep ours" or "take T3's" with a one-sentence reason (prefer T3's when theirs covers ours, since upstream maintains it).

Reply with only a JSON object, no prose and no code fence:
{"features":[{"id":"<feature id>","overlap":"duplicate|clash|none","evidence":["<PR number or commit hash and subject>"],"why":"<one sentence>","recommend":"keep ours|take T3's","recommendWhy":"<one sentence>"}]}
Include every feature id exactly once. Leave evidence empty and omit recommend for "none".

## Slub features
${list}

## Every T3 commit in ${input.pin}..${input.target} (hash, subject)
${input.commits.join("\n")}

## Release-note lines not already in the commits
${input.notes.length ? input.notes.join("\n") : "(none)"}
`;
}

export function parseJudgements(text: string): Judgement[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("The duplicate judge returned no JSON");
  const parsed = JSON.parse(text.slice(start, end + 1)) as { features?: Judgement[] };
  return (parsed.features ?? []).map((item) => ({
    id: String(item.id),
    overlap: item.overlap === "duplicate" || item.overlap === "clash" ? item.overlap : "none",
    evidence: Array.isArray(item.evidence) ? item.evidence.map(String) : [],
    why: String(item.why ?? ""),
    recommend:
      item.recommend === "take T3's" ? "take T3's" : item.recommend ? "keep ours" : undefined,
    recommendWhy: item.recommendWhy ? String(item.recommendWhy) : undefined,
  }));
}

export function renderReport(input: {
  pin: string;
  target: string;
  targetNote?: string | undefined;
  date: string;
  commitCount: number;
  releases: string[];
  results: FeatureResult[];
  judge: "claude" | "skipped" | string;
}) {
  const by = (verdict: FeatureResult["verdict"]) =>
    input.results.filter((r) => r.verdict === verdict);
  const duplicates = by("duplicate");
  const conflicts = by("conflict");
  const breaking = conflicts.filter((r) => r.severity === "breaks");
  const safe = by("safe");
  const lines = [
    `# T3 upstream audit: ${input.pin} → ${input.target}`,
    "",
    `${input.date}. ${input.commitCount} T3 commits, ${input.releases.length} releases in range.${input.targetNote ? ` ${input.targetNote}` : ""} This report changes nothing: the pin stays at ${input.pin}.`,
    "",
    `**${duplicates.length} duplicate, ${conflicts.length} conflict (${breaking.length} would break the build or drop T3 changes), ${safe.length} safe.**`,
  ];
  if (input.judge !== "claude")
    lines.push(
      "",
      `Duplicate check not run (${input.judge}); review the related changes manually.`,
    );
  lines.push("", "## Decisions for you", "");
  if (!duplicates.length)
    lines.push(input.judge === "claude" ? "No duplicate identified." : "Duplicate review pending.");
  for (const result of duplicates) {
    const j = result.judgement!;
    lines.push(
      `- **${result.feature.name}**: ${j.why} Evidence: ${j.evidence.join("; ") || "see related commits"}.`,
      `  - **Decision:** keep ours / take T3's. Suggested: ${j.recommend ?? "keep ours"}${j.recommendWhy ? `, because ${j.recommendWhy.replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/\.$/, "")}` : ""}.`,
    );
  }
  lines.push("", "## Conflicts", "");
  if (!conflicts.length) lines.push("None.");
  for (const result of [...breaking, ...conflicts.filter((r) => r.severity === "review")]) {
    lines.push(
      `- **${result.feature.name}** (${result.severity === "breaks" ? "must fix before moving the pin" : "review"}):`,
    );
    for (const reason of [...result.breaks, ...result.review]) lines.push(`  - ${reason}`);
  }
  for (const result of duplicates.filter((r) => r.breaks.length || r.review.length)) {
    lines.push(`- **${result.feature.name}** (also a duplicate, above):`);
    for (const reason of [...result.breaks, ...result.review]) lines.push(`  - ${reason}`);
  }
  lines.push(
    "",
    "## Safe",
    "",
    safe.length ? safe.map((r) => r.feature.name).join(", ") + "." : "None.",
  );
  lines.push("", "## T3 commits that touch Slub features", "");
  const touched = input.results.filter((r) => r.related.length);
  if (!touched.length) lines.push("None.");
  for (const result of touched) {
    lines.push(`- **${result.feature.name}**`);
    for (const line of result.related.slice(0, 12)) lines.push(`  - ${line}`);
    if (result.related.length > 12) lines.push(`  - …and ${result.related.length - 12} more`);
  }
  lines.push(
    "",
    "## Releases in range",
    "",
    input.releases.length
      ? input.releases.map((tag) => `\`${tag}\``).join(", ") + "."
      : "None found.",
    "",
  );
  return lines.join("\n");
}

function run(
  command: string,
  args: string[],
  options: { input?: string; allowFail?: boolean } = {},
) {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd: repo,
    encoding: "utf8",
    input: options.input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10 * 60 * 1000,
  });
  if (result.status !== 0) {
    if (options.allowFail) return null;
    throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr?.trim()}`);
  }
  return result.stdout;
}

// Reading hundreds of modules through separate git show calls exceeds the test
// timeout on macOS. Read only the audited sources, following barrel exports in batches.
export function auditTree(head: string, tree: string): TreeReader {
  const base = blobs(head);
  const merged = tree === head ? base : blobs(tree);
  const contents = new Map<string, string>();
  const paths = new Set([
    ...overrides.map((entry) => entry.upstream),
    ...features.flatMap((feature) => featureImports(feature).map((dep) => dep.target)),
  ]);
  while (paths.size) {
    const batch = [...paths].filter((path) => merged.has(path) && !contents.has(path));
    paths.clear();
    if (!batch.length) break;
    const output = NodeChildProcess.execFileSync("git", ["cat-file", "--batch"], {
      cwd: repo,
      input: batch.map((path) => merged.get(path)).join("\n") + "\n",
      maxBuffer: 64 * 1024 * 1024,
    });
    let offset = 0;
    for (const path of batch) {
      const headerEnd = output.indexOf(10, offset);
      const [oid, kind, size] = output.toString("utf8", offset, headerEnd).split(" ");
      if (kind !== "blob" || oid !== merged.get(path)) throw new Error(`Cannot read ${path}`);
      offset = headerEnd + 1;
      const source = output.toString("utf8", offset, offset + Number(size));
      offset += Number(size) + 1;
      contents.set(path, source);
      for (const match of source.matchAll(/export\s+\*\s+from\s+["']([^"']+)["']/g)) {
        const child = NodePath.posix.join(
          NodePath.posix.dirname(path),
          match[1]!.replace(/\.js$/, ""),
        );
        for (const file of [child, child + ".ts", child + ".tsx", child + "/index.ts"])
          paths.add(file);
      }
    }
  }
  return {
    blob: (rev, path) => (rev === head ? base : merged).get(path) ?? null,
    show: (rev, path) => (rev === tree ? (contents.get(path) ?? null) : null),
  };
}

function argValue(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function main() {
  const { pin, target, from, to, head, tags } = resolveStable(
    manifest.baseTag,
    argValue("--target"),
  );
  const { tree, conflicts } = mergePreview(to);
  const range = `${from}..${to}`;
  const history = (run("git", ["log", "--format=%H", range]) ?? "").split("\n");
  const commits = (run("git", ["log", "--no-merges", "--format=%h %s", range]) ?? "")
    .split("\n")
    .filter(Boolean);
  const included = new Set(history);
  const releases = [...tags]
    .filter(([tag, sha]) => (tag === target && tag !== pin) || included.has(sha))
    .map(([tag]) => tag);
  const prNumbers = new Set(
    commits.flatMap((line) => [...line.matchAll(/#(\d+)/g)].map((m) => m[1])),
  );
  const notes: string[] = [];
  for (const tag of releases) {
    const body = run(
      "gh",
      ["release", "view", tag, "-R", "pingdotgg/t3code", "--json", "body", "-q", ".body"],
      {
        allowFail: true,
      },
    );
    for (const line of (body ?? "").split("\n")) {
      const pr = line.match(/\/pull\/(\d+)/)?.[1];
      if (line.startsWith("* ") && (!pr || !prNumbers.has(pr)) && !notes.includes(line))
        notes.push(line);
    }
  }

  const gitTree = auditTree(head, tree);
  const commitsByPath = new Map<string, string[]>();
  const changes =
    run("git", [
      "log",
      "--no-merges",
      "--no-renames",
      "--format=%x00%h %s",
      "--name-only",
      range,
    ]) ?? "";
  for (const chunk of changes.split("\0")) {
    const [title, ...files] = chunk.split("\n");
    if (!title) continue;
    for (const file of files) {
      if (!file) continue;
      const matches = commitsByPath.get(file) ?? [];
      matches.push(title);
      commitsByPath.set(file, matches);
    }
  }
  const items = features.map((feature) => {
    const imports = featureImports(feature);
    // Translations and shared imports change in most commits; matching on them would bury the signal.
    const paths = [...feature.upstream, ...(feature.alsoTouches ?? [])].filter(
      (path) => !path.includes("/i18n/translations/"),
    );
    const byPath = paths.flatMap((path) => commitsByPath.get(path) ?? []);
    const words = feature.keywords.map(
      (word) =>
        new RegExp(`(^|[^\\w])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w]|$)`, "i"),
    );
    const byWord = commits.filter((line) => words.some((word) => word.test(line)));
    const related = [...new Set([...byPath, ...byWord])];
    const checks = deterministicCheck({
      feature,
      entries: overrides,
      imports,
      tree: gitTree,
      pin: head,
      target: tree,
    });
    return { feature, related, checks };
  });

  let judge: string = "skipped: --no-ai";
  let judgements: Judgement[] = [];
  if (!process.argv.includes("--no-ai") && commits.length) {
    const prompt = judgePrompt({ pin, target, items, commits, notes });
    const output = run(
      "claude",
      [
        "-p",
        "--model",
        "sonnet",
        "--tools",
        "",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
      ],
      { input: prompt, allowFail: true },
    );
    try {
      if (output === null) throw new Error("claude exited with an error");
      judgements = parseJudgements(output);
      judge = "claude";
    } catch (error) {
      judge = `failed: ${(error as Error).message}`;
    }
  } else if (!commits.length) judge = "claude";

  const results = items.map(({ feature, related, checks }) =>
    classify(
      feature,
      checks,
      related,
      judgements.find((j) => j.id === feature.id),
    ),
  );
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const report = renderReport({
    pin,
    target,
    targetNote: auditIdentity(head, to),
    date,
    commitCount: commits.length,
    releases,
    results,
    judge,
  });
  const out =
    argValue("--out") ?? NodePath.resolve(slub, "audits", `${date}-${pin}-to-${target}.md`);
  NodeFS.mkdirSync(NodePath.dirname(out), { recursive: true });
  const direct = (run("git", ["diff", "--name-only", from, head, "--", ".", ":!apps/slub"]) ?? "")
    .split("\n")
    .filter(Boolean);
  const upstream = new Set((run("git", ["diff", "--name-only", from, to]) ?? "").split("\n"));
  const touched = direct.filter((path) => upstream.has(path));
  const sections = [
    report,
    "## Merge preview",
    "",
    "Checks use the proposed merge tree, including Slub source changes. Conflicted paths need review after resolution.",
    "",
    `${conflicts.length} Git conflicts`,
    "",
    ...conflicts.map((path) => `- \`${path}\``),
    "",
    `${touched.length} of ${direct.length} paths changed outside apps/slub also changed upstream`,
    "",
    ...touched.map((path) => `- \`${path}\``),
    "",
  ].join("\n");
  NodeFS.writeFileSync(out, sections);
  console.log(sections);
  console.log(`Report saved to ${NodePath.relative(repo, out)}`);
  if (conflicts.length || results.some((r) => r.severity === "breaks" || r.verdict === "duplicate"))
    process.exitCode = 2;
}

if (import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1] ?? "")).href) main();
