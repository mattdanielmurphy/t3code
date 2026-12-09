import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, PlayIcon } from "lucide-react";
import { useCopyToClipboard } from "../web/src/hooks/useCopyToClipboard";
import { Button } from "../web/src/components/ui/button";
import { reportMarkdownActionFailure } from "../web/src/components/chat/markdownActionFailure";
import { isRunnableCommandLanguage } from "../web/src/components/chat/MarkdownCodeBlock.logic";
import type { wordsHast } from "../web/src/markdown/wordsHast";

type Root = ReturnType<typeof wordsHast>;
type Element = Extract<Root["children"][number], { type: "element" }>;
type ElementContent = Element["children"][number];

// Inline code alone on its line is how agents hand over a command, so a lowercase program name
// with shell-looking arguments (a flag, quote, path or variable) counts, not just the common CLIs
// the fenced-block check knows. A plain phrase like `a value` stays text.
const STANDALONE_COMMAND = /^(?:~|\.{1,2})?\/?[a-z][\w.@/-]*\s+(?:.*\s)?["'~$./-]/;

export function isStandaloneInlineCommand(text: string): boolean {
  return (
    !text.includes("\n") &&
    (isRunnableCommandLanguage("text", text) || STANDALONE_COMMAND.test(text))
  );
}

const isBreak = (node: ElementContent | undefined) =>
  node?.type === "element" && node.tagName === "br";

function trimCommandBoundary(content: ElementContent[], side: "start" | "end") {
  const index = () => (side === "start" ? 0 : content.length - 1);
  if (side === "start" && isBreak(content[0])) content.shift();
  const edge = content[index()];
  if (edge?.type === "text") {
    const value = edge.value.replace(side === "start" ? /^[ \t]*\n/ : /\n[ \t]*$/, "");
    if (value) content[index()] = { ...edge, value };
    else content.splice(index(), 1);
  }
  if (side === "end" && isBreak(content.at(-1))) content.pop();
}

function splitCommandParagraph(paragraph: Element): Element[] {
  const children = paragraph.children;
  const parts: Element[] = [];
  let start = 0;
  const addProse = (end: number) => {
    const prose = children.slice(start, end);
    if (start > 0) trimCommandBoundary(prose, "start");
    if (end < children.length) trimCommandBoundary(prose, "end");
    if (prose.length) parts.push({ ...paragraph, children: prose });
  };
  for (const [index, child] of children.entries()) {
    if (
      child.type !== "element" ||
      child.tagName !== "code" ||
      child.properties.dataInlineCode == null
    )
      continue;
    const value = child.children[0];
    if (value?.type !== "text" || !isStandaloneInlineCommand(value.value.trim())) continue;
    const before = children[index - 1];
    const after = children[index + 1];
    if (before && !isBreak(before) && !(before.type === "text" && /\n[ \t]*$/.test(before.value)))
      continue;
    if (after && !isBreak(after) && !(after.type === "text" && /^[ \t]*\n/.test(after.value)))
      continue;
    addProse(index);
    parts.push({ ...paragraph, children: [child] });
    start = index + 1;
  }
  if (parts.length === 0) return [paragraph];
  addProse(children.length);
  return parts;
}

function splitCommandLines<T extends Root | Element>(parent: T): T {
  let changed = false;
  const children = parent.children.flatMap<Root["children"][number]>((child) => {
    if (child.type !== "element") return [child];
    const parts =
      child.tagName === "p" && child.children.length > 1
        ? splitCommandParagraph(child)
        : [splitCommandLines(child)];
    changed ||= parts.length > 1 || parts[0] !== child;
    return parts;
  });
  return changed ? { ...parent, children } : parent;
}

const commandTrees = new WeakMap<Root, Root>();

// A single Markdown line break can leave a command inside the surrounding paragraph.
export function withInlineCommandBlocks(tree: Root): Root {
  const cached = commandTrees.get(tree);
  if (cached) return cached;
  const result = splitCommandLines(tree);
  commandTrees.set(tree, result);
  return result;
}

export function InlineCode({
  children,
  text,
  onRunShellCommand,
}: {
  children: ReactNode;
  text: string;
  onRunShellCommand?: ((command: string) => void) | undefined;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) => reportMarkdownActionFailure({ operation: "copy-inline-code" }, cause),
  });
  const label = isCopied ? gt("Copied") : gt("Copy code");
  const command = text.trim();
  const canRun = command.length > 0 && !command.endsWith("\\") && !/[\p{Cc}\p{Cf}]/u.test(text);
  return (
    <span className="group/slub-inline-code relative">
      {children}
      {canRun && onRunShellCommand ? (
        <span data-markdown-copy="" className="inline-block align-middle select-none">
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt("Run in terminal")}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onRunShellCommand(command);
            }}
          >
            <PlayIcon className="size-3 fill-current" />
          </Button>
        </span>
      ) : null}
      <span
        data-markdown-copy=""
        className="pointer-events-none absolute end-0 bottom-full z-10 rounded bg-secondary opacity-0 select-none group-hover/slub-inline-code:pointer-events-auto group-hover/slub-inline-code:opacity-100 group-focus-within/slub-inline-code:pointer-events-auto group-focus-within/slub-inline-code:opacity-100"
      >
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={label}
          onClick={() => copyToClipboard(text)}
        >
          {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
        </Button>
      </span>
    </span>
  );
}
