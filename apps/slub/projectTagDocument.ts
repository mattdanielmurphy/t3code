import type { JSONContent } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { projectTagTokens } from "./projectTags";

/** A route chip at the start of a line precedes its editable Markdown. */
export function leadingProjectTagSize(node: Node): number {
  const first = node.firstChild;
  return first?.type.name === "composer-project-tag" && !first.attrs.shareThreadId
    ? first.nodeSize
    : 0;
}

export function leadingProjectTagSource(line: string): string {
  if (!line.startsWith("⟦slub-project:")) return "";
  const tag = projectTagTokens(line)[0];
  return tag?.start === 0 && !tag.tag.shareThreadId ? tag.source : "";
}

export function projectTagDocument(document: JSONContent): JSONContent {
  if (!document.content) return document;
  return {
    ...document,
    content: document.content.flatMap((node) => {
      if (node.type !== "text" || !node.text) return [projectTagDocument(node)];
      const result: JSONContent[] = [];
      let cursor = 0;
      for (const token of projectTagTokens(node.text)) {
        if (token.start > cursor)
          result.push({ ...node, text: node.text.slice(cursor, token.start) });
        result.push({
          type: "composer-project-tag",
          attrs: { ...token.tag, source: token.source },
        });
        cursor = token.end;
      }
      if (cursor < node.text.length) result.push({ ...node, text: node.text.slice(cursor) });
      return result;
    }),
  };
}
