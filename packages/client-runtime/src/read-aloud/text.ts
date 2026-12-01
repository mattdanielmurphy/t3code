import type { Root, RootContent } from "mdast";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);
function spoken(node: Root | RootContent): string {
  if (
    ["code", "image", "imageReference", "html", "definition", "thematicBreak"].includes(node.type)
  )
    return "";
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "break") return " ";
  if (!("children" in node)) return "";
  if (node.type === "paragraph" && isDetailsFooter(node)) return "";
  const separator =
    node.type === "tableRow"
      ? ", "
      : ["root", "list", "table", "blockquote", "listItem"].includes(node.type)
        ? "\n\n"
        : "";
  const parts: string[] = [];
  let htmlDepth = 0;
  for (const child of node.children) {
    if (child.type === "html") {
      if (/^<\//.test(child.value)) htmlDepth = Math.max(0, htmlDepth - 1);
      else if (!/\/>\s*$/.test(child.value) && !/^<(?:br|hr|img|input|wbr)\b/i.test(child.value))
        htmlDepth++;
      continue;
    }
    if (htmlDepth === 0) parts.push(spoken(child));
  }
  return parts.filter(Boolean).join(separator);
}
// Agent replies end with a "Details: [file](path) · [Readthrough](url)" footer meant for clicking, not listening.
function isDetailsFooter(node: RootContent & { children: RootContent[] }): boolean {
  const first = node.children[0];
  const lead = first?.type === "strong" || first?.type === "emphasis" ? first.children[0] : first;
  return lead?.type === "text" && /^\s*details\s*:/i.test(lead.value);
}
export function speakableText(markdown: string): string {
  return spoken(parser.parse(markdown))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}
export function speechChunks(text: string) {
  return splitParagraphs(text).flatMap((paragraph) => {
    const chunks: string[] = [];
    let remaining = paragraph.trim();
    while (remaining.length > 3800) {
      const boundary = remaining.lastIndexOf(" ", 3800);
      const end = boundary > 1900 ? boundary : 3800;
      chunks.push(remaining.slice(0, end));
      remaining = remaining.slice(end).trim();
    }
    if (remaining) chunks.push(remaining);
    return chunks.map((text, index) => ({ text, lastInParagraph: index === chunks.length - 1 }));
  });
}
