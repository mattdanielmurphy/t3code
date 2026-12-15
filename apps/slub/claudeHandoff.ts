import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { stripProjectTags } from "./projectTags.ts";

export interface ClaudeChat {
  readonly position: number;
  readonly title: string;
  readonly date: string;
  readonly text: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageText(message: unknown): string[] {
  if (!record(message) || (message.sender !== "human" && message.sender !== "assistant")) return [];
  const parts = Array.isArray(message.content)
    ? message.content.flatMap((block: unknown) =>
        record(block) && block.type === "text" && typeof block.text === "string"
          ? [block.text]
          : [],
      )
    : [];
  const body =
    Array.isArray(message.content) && message.content.length
      ? parts.join("\n\n").trim()
      : typeof message.text === "string"
        ? message.text.trim()
        : "";
  return body ? [`${message.sender === "human" ? "You" : "Claude"}: ${body}`] : [];
}

/** Read only visible conversation text. Never import tool results, hidden reasoning or files. */
export function readClaudeChats(source: string): ClaudeChat[] {
  const data: unknown = JSON.parse(source);
  if (!Array.isArray(data)) return [];
  return data.flatMap((chat: unknown, position) => {
    if (!record(chat) || !Array.isArray(chat.chat_messages)) return [];
    const text = chat.chat_messages.flatMap(messageText).join("\n\n");
    const title = (typeof chat.name === "string" && chat.name.trim()) || text.slice(0, 70);
    const date = typeof chat.updated_at === "string" ? chat.updated_at.slice(0, 10) : "";
    return text ? [{ position, title, date, text }] : [];
  });
}

export function handoffDraft(source: string): string {
  // Copied chat history must not trigger commands or route paragraphs to other projects.
  const plain = replaceComposerContextReferences(stripProjectTags(source), (ref) => ref.label);
  return (
    "Where did I leave off, and what would you suggest next?\n\n" +
    plain
      .trim()
      .split(/\r?\n/u)
      .map((line) => "> " + line)
      .join("\n")
  );
}
