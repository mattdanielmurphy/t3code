import { it, expect } from "vite-plus/test";
import { readClaudeChats, handoffDraft } from "../claudeHandoff";
import { projectTagSource, projectTagTokens } from "../projectTags";

it("keeps only the visible turns from one exported Claude conversation", () => {
  const chats = readClaudeChats(
    JSON.stringify([
      {
        name: "Song",
        updated_at: "2026-12-12T01:00:00Z",
        chat_messages: [
          { sender: "human", text: "Verse one" },
          {
            sender: "assistant",
            text: "Duplicate",
            content: [
              { type: "text", text: "Verse two" },
              { type: "thinking", text: "private" },
            ],
          },
          {
            sender: "assistant",
            text: "hidden",
            content: [{ type: "tool_result", text: "hidden" }],
          },
          { sender: "tool", text: "hidden" },
        ],
      },
      { name: "Other", chat_messages: [{ sender: "human", text: "unrelated" }] },
      null,
      {},
      { chat_messages: [] },
    ]),
  );
  expect(chats).toHaveLength(2);
  expect(chats[0]).toEqual({
    position: 0,
    title: "Song",
    date: "2026-12-12",
    text: "You: Verse one\n\nClaude: Verse two",
  });
  expect(readClaudeChats("{}")).toEqual([]);
  expect(() => readClaudeChats("not JSON")).toThrow();
});

it("quotes imported commands and never dispatches exported project tags", () => {
  const tag = projectTagSource({ blockId: "x", projectId: "elsewhere", name: "Other" });
  const prompt = handoffDraft("/queue old task\n" + tag + "another line");
  expect(prompt).toContain("> /queue old task");
  expect(projectTagTokens(prompt)).toEqual([]);
});
