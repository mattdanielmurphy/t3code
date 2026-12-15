import type { ModelSelection } from "@t3tools/contracts";
import { foldSearchQuery, scoreSearchTerms } from "@t3tools/shared/paletteSearch";

export interface ProjectTag {
  readonly blockId: string;
  readonly projectId: string;
  readonly name: string;
  readonly continuation?: true;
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
      tokens.push({
        start: match.index,
        end: match.index + match[0].length,
        tag: {
          blockId: tag.blockId,
          projectId: tag.projectId,
          name: tag.name,
          ...("continuation" in tag && tag.continuation === true ? { continuation: true } : {}),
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

export function projectTagQuery(textBeforeCursor: string) {
  const match = /(?:^|\s)#(\p{L}[\p{L}\p{N}_-]*)$/u.exec(textBeforeCursor);
  return match ? { query: match[1]!, length: match[1]!.length + 1 } : null;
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

/** The serialized chips are draft data; bare hashtags, headings and issue refs stay literal. */
export function planSend(draft: SendDraft): SendComponent[] {
  const lines = draft.text.split("\n").map((line) => {
    return { text: stripProjectTags(line), tag: projectTagTokens(line)[0]?.tag };
  });
  const blocks: { tag: ProjectTag; start: number; end: number }[] = [];
  for (const [index, line] of lines.entries()) {
    if (!line.tag) continue;
    const previous = blocks.at(-1);
    if (
      previous?.end === index &&
      previous.tag.blockId === line.tag.blockId &&
      previous.tag.projectId === line.tag.projectId
    )
      previous.end = index + 1;
    else blocks.push({ tag: line.tag, start: index, end: index + 1 });
  }
  const defaults = { modelSelection: draft.modelSelection, thinkingLevel: draft.thinkingLevel };
  if (blocks.length === 0)
    return [
      {
        id: "current",
        text: draft.text,
        projectId: draft.projectId,
        target: "current",
        ...defaults,
      },
    ];
  const currentLines = lines.map((line) => line.text);
  const routed = blocks.map((block) => {
    const text = lines
      .slice(block.start, block.end)
      .map((line) => line.text)
      .join("\n")
      .trim();
    const rest = lines
      .filter((_, index) => index < block.start || index >= block.end)
      .map((line) => line.text)
      .join("\n")
      .trim();
    currentLines[block.start] =
      `[Sent to ${block.tag.name}, not for you]\n${currentLines[block.start]}`;
    currentLines[block.end - 1] += "\n[/Sent]";
    return {
      id: `${block.tag.blockId}:${block.start}`,
      projectId: block.tag.projectId,
      target: "new" as const,
      text: rest ? `${text}\n\n[Context from the rest of the message]\n${rest}` : text,
      ...defaults,
    };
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
  ];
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
