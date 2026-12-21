import type { ModelSelection } from "@t3tools/contracts";
import { foldSearchQuery, scoreSearchTerms } from "@t3tools/shared/paletteSearch";

export interface ProjectTag {
  readonly blockId: string;
  readonly projectId: string;
  readonly name: string;
  /** Explicitly chosen inline recipient. Unlike a project block this shares just one paragraph. */
  readonly shareThreadId?: string;
  readonly continuation?: true;
  /** Already opened in its own thread: Send marks the block here and routes nothing. */
  readonly opened?: true;
}

export function projectTagSource(tag: ProjectTag): string {
  return `⟦slub-project:${encodeURIComponent(JSON.stringify(tag))}⟧`;
}

export function projectTagTokens(text: string) {
  const tokens: { start: number; end: number; tag: ProjectTag; source: string }[] = [];
  for (const match of text.matchAll(/⟦slub-project:([^⟧\n]+)⟧/gu)) {
    try {
      const tag: unknown = JSON.parse(decodeURIComponent(match[1]!));
      if (
        typeof tag !== "object" ||
        tag === null ||
        !("blockId" in tag) ||
        typeof tag.blockId !== "string" ||
        !("projectId" in tag) ||
        typeof tag.projectId !== "string" ||
        !("name" in tag) ||
        typeof tag.name !== "string"
      )
        continue;
      if (
        "shareThreadId" in tag &&
        (typeof tag.shareThreadId !== "string" ||
          !tag.shareThreadId ||
          "continuation" in tag ||
          "opened" in tag)
      )
        continue;
      tokens.push({
        start: match.index,
        end: match.index + match[0].length,
        tag: {
          blockId: tag.blockId,
          projectId: tag.projectId,
          name: tag.name,
          ...("shareThreadId" in tag && typeof tag.shareThreadId === "string"
            ? { shareThreadId: tag.shareThreadId }
            : {}),
          ...("continuation" in tag && tag.continuation === true ? { continuation: true } : {}),
          ...("opened" in tag && tag.opened === true ? { opened: true } : {}),
        },
        source: match[0],
      });
    } catch {
      // Malformed clipboard text stays literal and never routes a message.
    }
  }
  return tokens;
}

export function stripProjectTags(text: string): string {
  let result = text;
  for (const token of projectTagTokens(text).toReversed()) {
    result = result.slice(0, token.start) + result.slice(token.end);
  }
  return result;
}

export function projectTagQuery(textBeforeCursor: string, multiword = false) {
  const share = /\(#(\p{L}[\p{L}\p{N}_-]*)$/u.exec(textBeforeCursor);
  if (share) return { query: share[1]!, length: share[0].length, share: true };
  const match = multiword
    ? /(?:^|[ \t])#(\p{L}[\p{L}\p{N}\p{M}_-]*(?: +[\p{L}\p{N}\p{M}_-]+)* *)$/u.exec(
        textBeforeCursor,
      )
    : /(?:^|\s)#(\p{L}[\p{L}\p{N}_-]*)$/u.exec(textBeforeCursor);
  return match ? { query: match[1]!, length: match[1]!.length + 1 } : null;
}

/** Spaces belong to an inline tag only while they can complete a project name. */
export function searchMultiwordTagProjects<
  T extends { readonly title: string; readonly lastUsed: string },
>(projects: ReadonlyArray<T>, query: string): T[] {
  if (!query.includes(" ")) return searchTagProjects(projects, query);
  const foldName = (name: string) => foldSearchQuery(name.replace(/[_-]+/g, " "));
  const prefix = foldName(query) + (query.endsWith(" ") ? " " : "");
  return projects
    .filter((project) => foldName(project.title).startsWith(prefix))
    .sort(
      (a, b) =>
        Number(foldName(b.title) === prefix) - Number(foldName(a.title) === prefix) ||
        b.lastUsed.localeCompare(a.lastUsed),
    );
}

export function searchTagProjects<T extends { readonly title: string; readonly lastUsed: string }>(
  projects: ReadonlyArray<T>,
  query: string,
): T[] {
  const folded = foldSearchQuery(query);
  return projects
    .flatMap((project) => {
      const initials = project.title
        .split(/[^\p{L}\p{N}]+/u)
        .map((word) => word[0] ?? "")
        .join("");
      const match = scoreSearchTerms(folded, [project.title, initials], { typos: true });
      return match ? [{ project, score: match.score }] : [];
    })
    .sort((a, b) => b.score - a.score || b.project.lastUsed.localeCompare(a.project.lastUsed))
    .map(({ project }) => project);
}

export interface SendComponent {
  readonly autoIntake?: boolean;
  readonly share?: Pick<ProjectTag, "blockId" | "name">;
  readonly id: string;
  readonly text: string;
  readonly projectId: string | null;
  readonly target: "current" | "new" | { readonly threadId: string };
  readonly modelSelection: ModelSelection;
  readonly thinkingLevel: string | null;
}

export interface SendDraft {
  readonly text: string;
  readonly projectId: string | null;
  readonly modelSelection: ModelSelection;
  readonly thinkingLevel: string | null;
}

interface TagLine {
  readonly source: string;
  readonly text: string;
  readonly tag: ProjectTag | undefined;
  readonly tokens: number;
}

function tagLines(text: string): TagLine[] {
  return text.split("\n").map((source) => {
    const tokens = projectTagTokens(source);
    return { source, text: stripProjectTags(source), tag: tokens[0]?.tag, tokens: tokens.length };
  });
}

function tagBlocks(lines: ReadonlyArray<TagLine>) {
  const blocks: { tag: ProjectTag; start: number; end: number }[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line.tag || line.tag.shareThreadId) continue;
    const previous = blocks.at(-1);
    if (
      previous?.end === index &&
      previous.tag.blockId === line.tag.blockId &&
      previous.tag.projectId === line.tag.projectId
    )
      previous.end = index + 1;
    else blocks.push({ tag: line.tag, start: index, end: index + 1 });
  }
  return blocks;
}

const blockText = (lines: ReadonlyArray<TagLine>, start: number, end: number) =>
  lines
    .slice(start, end)
    .map((line) => line.text)
    .join("\n")
    .trim();

const restText = (lines: ReadonlyArray<TagLine>, start: number, end: number) =>
  lines
    .filter((_, index) => index < start || index >= end)
    .map((line) => line.text)
    .join("\n")
    .trim();

// Matt, 2026-12-18, on a routed message whose rest read like part of the request: "What I'm seeing
// above here is not formatted properly because it's confusing me. It makes me think that you're doing
// the wrong action." The rest now sits under a rule, a plain label and a quote, so the bubble and the
// agent both read it as background, never as the ask.
export const CONTEXT_HEADING =
  "**Background only, not a request:** the rest of the message this was split from.";

/** How a routed block carries the rest of its message; an empty context adds nothing. */
export function withContext(text: string, context: string): string {
  if (!context) return text;
  const quoted = context
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  return `${text}\n\n---\n\n${CONTEXT_HEADING}\n\n${quoted}`;
}

/** The serialized chips are draft data; bare hashtags, headings and issue refs stay literal. */
export function planSend(draft: SendDraft): SendComponent[] {
  const lines = tagLines(draft.text);
  const blocks = tagBlocks(lines);
  const defaults = { modelSelection: draft.modelSelection, thinkingLevel: draft.thinkingLevel };
  const shares = lines.flatMap((line, index) => {
    const tag = line.tag;
    if (!tag?.shareThreadId || !line.text.trim() || line.tokens !== 1) return [];
    return [
      {
        id: tag.blockId + ":" + index,
        projectId: tag.projectId,
        target: { threadId: tag.shareThreadId },
        share: { blockId: tag.blockId, name: tag.name },
        text: line.text.trim(),
        ...defaults,
      },
    ];
  });
  if (blocks.length === 0 && !lines.some((line) => line.tag?.shareThreadId))
    return [
      {
        id: "current",
        text: draft.text,
        projectId: draft.projectId,
        target: "current",
        ...defaults,
      },
    ];
  const currentLines = lines.map((line) =>
    line.tag?.shareThreadId ? line.text.trimEnd() : line.text,
  );
  const routed = blocks.flatMap((block) => {
    currentLines[block.start] =
      `[Sent to ${block.tag.name}, not for you]\n${currentLines[block.start]}`;
    currentLines[block.end - 1] += "\n[/Sent]";
    if (block.tag.opened) return [];
    return [
      {
        id: `${block.tag.blockId}:${block.start}`,
        projectId: block.tag.projectId,
        target: "new" as const,
        text: withContext(
          blockText(lines, block.start, block.end),
          restText(lines, block.start, block.end),
        ),
        ...defaults,
      },
    ];
  });
  return [
    {
      id: "current",
      text: currentLines.join("\n"),
      projectId: draft.projectId,
      target: "current",
      ...defaults,
    },
    ...routed,
    ...shares,
  ];
}

export interface TagBlockSplit {
  readonly tag: ProjectTag;
  /** The block exactly as `planSend` would route it. */
  readonly block: string;
  /** The other lines, as `planSend` would attach them. */
  readonly context: string;
  /** The draft with the block taken out. */
  readonly without: string;
  /** The draft with the block marked as already opened in its own thread. */
  readonly kept: string;
}

/**
 * Splits a draft around one tagged block. `tokenIndex` counts chips in document order, so a
 * block pasted twice (same id) is still told apart.
 */
export function splitTagBlock(text: string, tokenIndex: number): TagBlockSplit | null {
  const lines = tagLines(text);
  let seen = 0;
  const lineIndex = lines.findIndex((line) => {
    seen += line.tokens;
    return tokenIndex < seen;
  });
  const block = tagBlocks(lines).find((entry) => entry.start <= lineIndex && lineIndex < entry.end);
  if (tokenIndex < 0 || !block) return null;
  const before = lines.slice(0, block.start).map((line) => line.source);
  const after = lines.slice(block.end).map((line) => line.source);
  // Taking a block out from between two blank lines must not leave a double gap.
  if (before.at(-1)?.trim() === "" && (after.length === 0 || after[0]?.trim() === "")) before.pop();
  if (before.length === 0 && after[0]?.trim() === "") after.shift();
  const marked = lines.slice(block.start, block.end).map((line) => {
    let source = line.source;
    for (const token of projectTagTokens(source).toReversed()) {
      source =
        source.slice(0, token.start) +
        projectTagSource({ ...token.tag, opened: true }) +
        source.slice(token.end);
    }
    return source;
  });
  return {
    tag: block.tag,
    block: blockText(lines, block.start, block.end),
    context: restText(lines, block.start, block.end),
    without: [...before, ...after].join("\n"),
    kept: [
      ...lines.slice(0, block.start).map((line) => line.source),
      ...marked,
      ...lines.slice(block.end).map((line) => line.source),
    ].join("\n"),
  };
}

/** Receipts survive a failed send, so retrying the draft cannot duplicate successful routes. */
export async function dispatchSendPlan(
  plan: ReadonlyArray<SendComponent>,
  execute: (component: SendComponent) => Promise<void>,
  receipts: Set<string> = new Set(),
) {
  for (const component of plan) {
    const receipt = JSON.stringify(component);
    if (receipts.has(receipt)) continue;
    await execute(component);
    receipts.add(receipt);
  }
}
