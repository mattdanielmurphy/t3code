import type { JSONContent } from "@tiptap/core";
import { projectTagTokens } from "./projectTags";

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
