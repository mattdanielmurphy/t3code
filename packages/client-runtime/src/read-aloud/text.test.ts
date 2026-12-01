import { describe, expect, it } from "vite-plus/test";
import { speakableText, splitParagraphs, speechChunks } from "./text.ts";
describe("spoken markdown", () => {
  it("drops code, images and HTML and preserves link and inline-code text", () => {
    expect(
      speakableText(
        "# Hello **world**\n\n[Read this](https://example.invalid) and `that`.\n\n```ts\nsecret code\n```\n\n![photo](a.png) <div>Okay</div>",
      ),
    ).toBe("Hello world\n\nRead this and that.");
  });
  it("collapses table cells into spoken rows and caps long paragraphs", () => {
    expect(splitParagraphs(" First.\n\nSecond. ")).toEqual(["First.", "Second."]);
    expect(speakableText("`<em>spoken</em>` and <em>hidden</em>")).toBe("<em>spoken</em> and");
    expect(speakableText("| Name | Count |\n| --- | --- |\n| Apples | 3 |")).toBe(
      "Name, Count\n\nApples, 3",
    );
    const paragraphs = speechChunks("First.\n\n" + "long ".repeat(1500));
    expect(paragraphs[0]).toEqual({ text: "First.", lastInParagraph: true });
    expect(paragraphs.map((chunk) => chunk.lastInParagraph)).toEqual([true, false, true]);
    expect(paragraphs.every((text) => text.text.length <= 3800)).toBe(true);
    expect(
      paragraphs
        .slice(1)
        .map((chunk) => chunk.text)
        .join(" "),
    ).toBe("long ".repeat(1500).trim());
  });
});

describe("details footer", () => {
  it("never reads the Details link line aloud", () => {
    expect(
      speakableText(
        "Done.\n\nDetails: [2026-12-01-x.md](/Users/matt/x.md) · [Readthrough](https://mattmurphy.ca/claude/code/x)",
      ),
    ).toBe("Done.");
  });
});
