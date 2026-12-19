// @effect-diagnostics nodeBuiltinImport:off -- One cancellable native model request over private pipes.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import type { OrchestrationThreadSearchMatch, ThreadId } from "@t3tools/contracts";
import { foldInPlace, type threadSearchDescription } from "@t3tools/shared/paletteSearch";
import * as Effect from "effect/Effect";

type Description = NonNullable<ReturnType<typeof threadSearchDescription>>;
export type DescriptionRow = Required<
  Omit<OrchestrationThreadSearchMatch, "snippet" | "hits" | "quality">
> & {
  readonly text: string;
  readonly threadTitle?: string;
  readonly projectTitle?: string;
};

const SHORTLIST = 12;
let busy = false;

/** Only the packaged Mac has the helper. No external service, logs, persistent vectors or queue. */
function localSimilarity(
  query: string,
  passages: string[],
  signal: AbortSignal,
): Promise<number[]> {
  if (busy || signal.aborted || !import.meta.dirname) return Promise.resolve([]);
  const executable = NodePath.join(import.meta.dirname, "ThreadSimilarity");
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      executable,
      [],
      {
        signal,
        timeout: 1200,
        killSignal: "SIGKILL",
        maxBuffer: 4096,
        encoding: "utf8",
        env: {},
      },
      (error, stdout) => {
        busy = false;
        if (!error) {
          try {
            const scores: unknown = JSON.parse(stdout);
            if (
              Array.isArray(scores) &&
              scores.length === passages.length &&
              scores.every((value) => Number.isFinite(value) && Math.abs(value) <= 1.001)
            ) {
              resolve(scores);
              return;
            }
          } catch {
            // Malformed output has the same fallback as an unavailable model.
          }
        }
        resolve([]);
      },
    );
    busy = true;
    // A missing or exiting helper can close its input before the write finishes.
    child.stdin?.on("error", () => {}).end(JSON.stringify({ query, passages }));
  });
}

type Evidence = {
  readonly row: DescriptionRow;
  readonly offset: number;
  readonly strength: number;
};

type Candidate = {
  readonly terms: Set<string>;
  readonly userTerms: Set<string>;
  readonly title: string;
  best: Evidence;
  hits: number;
};

export const rankDescription = Effect.fn("ThreadSearch.rankDescription")(function* (
  description: Description,
  rows: readonly DescriptionRow[],
  limit: number,
  snippet: (text: string, offset: number) => string,
  similarity: typeof localSimilarity = localSimilarity,
) {
  const { terms, excluded } = description;
  const candidates = new Map<ThreadId, Candidate>();
  const blocked = new Set<ThreadId>();
  // Terms contain only letters and digits. Check word starts again after the trigram lookup.
  const pattern = (term: string) => new RegExp("(?<![\\p{L}\\p{N}])" + term, "u");
  const patterns = terms.map(pattern);
  const exclusions = excluded.map((group) => group.map(pattern));
  const rejects = (text: string) =>
    exclusions.some((group) => group.every((word) => word.test(text)));
  for (const row of rows) {
    if (blocked.has(row.threadId)) continue;
    const title = [row.projectTitle, row.threadTitle].join(" ");
    const header = foldInPlace(title);
    const text = foldInPlace(row.text);
    // A passing assistant aside isn't the subject of a conversation. Never return that aside
    // as evidence. An excluded title, project or user request disqualifies the entire thread.
    const rejected = rejects(text);
    if (rejects(header) || (rejected && row.source === "user")) {
      blocked.add(row.threadId);
      candidates.delete(row.threadId);
      continue;
    }
    if (rejected) continue;
    const matches = patterns.flatMap((regex, i) => {
      const offset = text.search(regex);
      return offset < 0 ? [] : [{ term: terms[i]!, offset }];
    });
    if (!matches.length) continue;
    const evidence = {
      row,
      offset: Math.min(...matches.map((match) => match.offset)),
      strength: matches.length + (row.source === "user" ? 0.5 : 0),
    };
    const candidate = candidates.get(row.threadId) ?? {
      terms: new Set(terms.filter((_, i) => patterns[i]!.test(header))),
      userTerms: new Set<string>(),
      title,
      best: evidence,
      hits: 0,
    };
    for (const { term } of matches) {
      candidate.terms.add(term);
      if (row.source === "user") candidate.userTerms.add(term);
    }
    if (evidence.strength > candidate.best.strength) candidate.best = evidence;
    candidate.hits++;
    candidates.set(row.threadId, candidate);
  }

  const shortlist = [...candidates.values()]
    .map((candidate) => {
      const { row, offset, strength } = candidate.best;
      const excerpt = snippet(row.text, offset);
      const coverage = candidate.terms.size / terms.length;
      const lexical =
        coverage +
        (candidate.userTerms.size * 0.18 + strength * 0.1) / terms.length +
        Math.min(candidate.hits, 5) * 0.02;
      return { candidate, row, excerpt, lexical };
    })
    .sort((a, b) => b.lexical - a.lexical)
    .slice(0, SHORTLIST);
  const scores =
    shortlist.length < 2
      ? []
      : yield* Effect.promise<number[]>((signal) =>
          similarity(
            // Introductory wording ("the project where we…") can swamp a short topic.
            terms.join(" "),
            shortlist.map(
              ({ candidate, excerpt }) =>
                candidate.title.slice(0, 72) + " " + excerpt.slice(0, 180),
            ),
            signal,
          ).catch(() => []),
        );
  const matches = shortlist
    .map(({ candidate, row, excerpt, lexical }, i) => ({
      threadId: row.threadId,
      projectId: row.projectId,
      messageId: row.messageId,
      messageCreatedAt: row.messageCreatedAt,
      source: row.source,
      snippet: excerpt,
      hits: candidate.hits,
      quality: lexical + (scores[i] ?? 0) * 0.55,
    }))
    .sort((a, b) => b.quality - a.quality)
    .slice(0, limit);
  return { matches };
});
