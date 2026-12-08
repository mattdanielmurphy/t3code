import { expect, it } from "vite-plus/test";
import { checkAmbiguity, readAmbiguityReply } from "../ambiguityCheck.ts";
import { inlineClaudeImagePlacements } from "../inlineClaudeImages.ts";
import { snippetCommand } from "../snippetCommand.ts";

const ambiguousDraft = "Move the meeting forward by two days.";
const flag = {
  excerpt: "forward by two days",
  readings: [
    { label: "Earlier", replacement: "to two days before its scheduled date" },
    { label: "Later", replacement: "to two days after its scheduled date" },
  ],
};

it("keeps a flag only when its excerpt is unique and the two readings differ", () => {
  const payload = JSON.stringify({ flag });
  expect(readAmbiguityReply(ambiguousDraft, payload)).toEqual({ status: "checked", flag });
  expect(readAmbiguityReply(`${ambiguousDraft} ${ambiguousDraft}`, payload)).toEqual({
    status: "checked",
    flag: null,
  });
  expect(readAmbiguityReply("Make the meeting Wednesday.", payload)).toEqual({
    status: "checked",
    flag: null,
  });
  expect(readAmbiguityReply(ambiguousDraft, "bad reply")).toEqual({ status: "failed" });
});

it("checks the entire draft in one request and returns the validated flag", async () => {
  let calls = 0;
  const result = await checkAmbiguity(ambiguousDraft, { groq: "test" }, async (_url, request) => {
    calls++;
    const sent = JSON.parse(String(request.body));
    expect(JSON.parse(sent.messages[1].content)).toEqual({ draft: ambiguousDraft });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ flag }) } }] });
  });
  expect(calls).toBe(1);
  expect(result).toEqual({ status: "checked", flag });
  expect(await checkAmbiguity(ambiguousDraft, {})).toEqual({ status: "unavailable" });
});

it("places duplicate screenshot names using their individual attachment IDs", () => {
  const first = "[Image: Screen <1>.png; ref=image_1]";
  const second = "[Image: Screen <1>.png; ref=image_2]";
  const text = `Compare ${first} with ${second}. Keep ${first}.`;
  const payload = (reference: number, id: string) =>
    `<context kind="image" id="image_${reference}">\nname: Screen <1>.png\nmimeType: image/png\nsizeBytes: 12\nattachmentId: ${id}\n</context>`;
  const prompt = `${text}\n\n<t3_context version="1">\n${payload(2, "saved_2")}\n${payload(1, "saved_1")}\n</t3_context>`;
  expect(inlineClaudeImagePlacements(prompt)).toEqual([
    { id: "saved_1", after: text.indexOf(first) + first.length },
    { id: "saved_2", after: text.indexOf(second) + second.length },
  ]);
  expect(inlineClaudeImagePlacements(text)).toEqual([]);
});

it("prepares only complete supported snippets and keeps shell syntax out of the wrapper", () => {
  const python = 'print("$(text) ★")\n';
  const pythonCommand = snippetCommand("python", python);
  expect(pythonCommand).toMatch(/^python3 -c /);
  expect(pythonCommand).not.toContain("$(text)");
  expect(snippetCommand("js", "console.log('ok')\n")).toMatch(/^bun -e /);
  expect(snippetCommand("js", "console.log('typing')")).toBeNull();
  expect(snippetCommand("js", "console.log('\u001b')\n")).toBeNull();
  expect(snippetCommand("python", `${"★".repeat(4096)}\n`)).toBeNull();
  expect(snippetCommand("txt", "some text\n")).toBeNull();
});
