import { OrchestrationMessageContext, TRIAGE_PROMPT_FILE_NAME } from "@t3tools/contracts";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { autoIntakeContext, autoIntakeUserText, forAutoIntakeProvider } from "../autoIntake.ts";

const decodeContext = Schema.decodeSync(OrchestrationMessageContext);
const encodeContext = Schema.encodeSync(OrchestrationMessageContext);

it("round-trips the routing choice without putting instructions into history", () => {
  const text = "Please help\n\n## User request\n\nDo not lose this.";
  const context = decodeContext(encodeContext(autoIntakeContext(text)!));
  const message = { text, role: "user", context };
  const provider = forAutoIntakeProvider(message);
  expect(provider.text).toContain("Auto intake agent");
  expect(provider.text).toContain("t3_thread_organize using action pin");
  expect(provider.text).toContain("Claude.ai chats");
  expect(provider.text.endsWith(text)).toBe(true);
  expect(autoIntakeUserText(provider.text)).toBe(text);
  expect(resolveUserMessagePresentation(message).text).toBe(text);
  expect(JSON.stringify(message)).not.toContain("intake agent");
  expect(forAutoIntakeProvider({ text })).toEqual({ text });
  expect(autoIntakeContext(`[${TRIAGE_PROMPT_FILE_NAME}](file:///playbook)`)).toBeUndefined();
});

it("unwraps only the old generated prefix, preserving headings, quotes and whitespace", () => {
  const text = "  where is my voice app?\n\n## User request\n\nsecond part  ";
  const provider = forAutoIntakeProvider({ text, context: autoIntakeContext(text) });
  const legacy = provider.text.replace(
    /Keep routing instructions,[\s\S]*?(?=## User request)/u,
    "",
  );
  expect(autoIntakeUserText(legacy)).toBe(text);
  expect(resolveUserMessagePresentation({ role: "user", text: legacy }).text).toBe(text);
  expect(resolveUserMessagePresentation({ role: "assistant", text: legacy }).text).toBe(legacy);
  for (const prose of [
    text,
    "You are Slub Code's Auto intake agent.\n\n## User request\n\nhello",
    "Quote: " + legacy,
  ]) {
    expect(autoIntakeUserText(prose)).toBe(prose);
  }
});
