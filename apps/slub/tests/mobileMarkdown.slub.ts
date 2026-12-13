import { expect, it, vi } from "vite-plus/test";
import { auditedSource } from "../scripts/stageUpstream";

// Load the staged exports through Vite. The native project has its own compiler
// options, and upstream does not declare Slub's messagePreviewText.
const markdown = await vi.importActual<{
  messagePreviewText: (source: string) => string;
  markdownForNativeRendering: (source: string, fileLink: RegExp) => string;
  parseMarkdownDocument: (source: string) => { children: { type: string }[] };
}>("../../mobile/src/lib/markdownDocument");

it.each([
  ["## **Release** with *italics*\nMore details", "Release with italics"],
  ["- [Docs](https://example.org) and ~~old~~", "Docs and old"],
  ["1. Run `a * b`", "Run a * b"],
  ["\\*literal\\* and 2 * 3", "*literal* and 2 * 3"],
  ["`**literal**`", "**literal**"],
  ["```ts\nconst title = '**literal**';\n```", "const title = '**literal**';"],
  ["plain text\r\nnext line", "plain text"],
])("uses rendered text for the compact message preview of %s", (source, expected) => {
  expect(markdown.messagePreviewText(source)).toBe(expected);
});

it("preserves code and tables when preparing a reply for the native renderer", () => {
  const reply = [
    "## Heading",
    "**Bold** *italic* [Docs](https://example.org) `a * b`",
    "- First\n- Second",
    "1. First\n2. Second",
    "```ts\nconst text = '**literal**';\n```",
    "| Name | Status |\n| --- | --- |\n| iOS | **Ready** |",
  ].join("\n\n");
  const source = markdown.markdownForNativeRendering(reply, /^file:/);
  const blocks = markdown.parseMarkdownDocument(source).children;
  expect(blocks.map((block) => block.type)).toEqual([
    "heading",
    "paragraph",
    "list",
    "list",
    "code",
    "table",
  ]);
  expect(blocks[4]).toMatchObject({ lang: "ts", value: "const text = '**literal**';" });
});

it("passes only the live tail to the native streaming parser, keeping finished messages literal", () => {
  const feed = auditedSource("apps/mobile/src/features/threads/ThreadFeed.tsx");
  expect(feed).toContain("streaming={message.streaming}");
  expect(feed).toContain("props.streaming && blockIndex === blocks.length - 1");
  expect(feed).toContain("streaming={streaming && segmentIndex === block.segments.length - 1}");
  const native = auditedSource("apps/mobile/src/native/EnrichedMarkdownText.tsx");
  expect(native).toContain("streaming={props.streaming ?? false}");
  expect(native).toContain('const boldFontWeight = "bold"');
});

it("renders the body of linked and pending guest messages as selectable Markdown", () => {
  const linked = auditedSource("apps/mobile/src/features/threads/LinkedThreadSheet.tsx");
  expect(linked.match(/markdown=\{entry\.message\.text\}/g)).toHaveLength(2);
  expect(linked).toContain("streaming={entry.message.streaming}");
  const guest = auditedSource("apps/mobile/src/features/threads/ThreadGuestShareBar.tsx");
  expect(guest).toContain("markdown={message.text}");
  expect(guest).toContain("fileEmbedLabel={(href) => href}");
});
