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
  expect(provider.text).not.toContain("t3_thread_organize");
  expect(provider.text).not.toMatch(/\bpin\b/iu);
  expect(provider.text).toContain("Claude.ai chats");
  expect(provider.text.endsWith(text)).toBe(true);
  expect(autoIntakeUserText(provider.text)).toBe(text);
  expect(resolveUserMessagePresentation(message).text).toBe(text);
  expect(JSON.stringify(message)).not.toContain("intake agent");
  expect(forAutoIntakeProvider({ text })).toEqual({ text });
  expect(autoIntakeContext(`[${TRIAGE_PROMPT_FILE_NAME}](file:///playbook)`)).toBeUndefined();
});

it("unwraps the older copy that told agents to pin threads", () => {
  const text = "hello there";
  const pinning =
    "You are Slub Code's Auto intake agent." +
    forAutoIntakeProvider({ text, context: autoIntakeContext(text) })
      .text.replace(/Keep routing instructions,[\s\S]*?(?=## User request)/u, "")
      .slice("You are Slub Code's Auto intake agent.".length)
      .replace(
        "Report each launched thread by the link returned by t3_thread_launch and explain any item that still needs attention. Keep",
        "Pin each thread you start with t3_thread_organize using action pin and the returned threadId. Report each launched thread by the link returned by t3_thread_launch and explain any item that still needs attention. Keep",
      );
  expect(pinning).toContain("action pin");
  expect(autoIntakeUserText(pinning)).toBe(text);
});

it("unwraps only the old generated prefix, preserving headings, quotes and whitespace", () => {
  const text = "  where is my voice app?\n\n## User request\n\nsecond part  ";
  const provider = forAutoIntakeProvider({ text, context: autoIntakeContext(text) });
  const legacy = provider.text.replace(
    /Keep routing instructions,[\s\S]*?(?=## User request)/u,
    "",
  );
  const legacyProvider = legacy.replace(
    "## User request",
    `Keep routing instructions, tool names and background rules out of the answer. Say what happened in plain language. Explain a project rule only when it changes the result, and say where it applies.

When someone wants to resume a Claude chat, distinguish local Claude Code threads from Claude.ai chats. Check available history before saying what you found. If a web chat is missing, explain that Claude sign-in, chat history, and individual connections such as Asana are separate. Offer "Continue a Claude chat" from search. Never infer that sign-in or a connector failed from a missing chat.

## User request`,
  );
  const initialLegacy =
    "You are Slub Code's Auto intake agent. Choosing Auto authorizes you to route this request and start the project threads it needs.\n\n" +
    "Read the complete request and its attachments before routing. Identify each distinct task and keep related details and corrections together. Use t3_project_list to look up the actual projects. A project mentioned as a source, example, or dependency is not automatically the destination. When a passage says it was already sent to a tagged project, skip it.\n\n" +
    "For each separate piece of work, use t3_thread_launch with the destination projectId and message. Preserve the user's wording, constraints, dependencies, and relevant evidence. If the evidence can't be copied into a launch, include a link to this original thread and say what to inspect. Give each launch a stable clientRequestId and reuse it if the reply is lost. If the user asks for work that genuinely needs a new project, use t3_project_create and launch there. Ask a focused question if creating or choosing a project depends on a decision you cannot infer. Answer simple questions here when they need no project work. Honor any request to queue something for later. Report each launched thread by its returned link and explain any item that still needs attention.\n\n" +
    "## User request\n\n" +
    text;
  expect(autoIntakeUserText(legacy)).toBe(text);
  expect(autoIntakeUserText(legacyProvider)).toBe(text);
  expect(autoIntakeUserText(initialLegacy)).toBe(text);
  expect(resolveUserMessagePresentation({ role: "user", text: legacy }).text).toBe(text);
  expect(resolveUserMessagePresentation({ role: "user", text: legacyProvider }).text).toBe(text);
  expect(resolveUserMessagePresentation({ role: "user", text: initialLegacy }).text).toBe(text);
  expect(resolveUserMessagePresentation({ role: "assistant", text: legacy }).text).toBe(legacy);
  for (const prose of [
    text,
    "You are Slub Code's Auto intake agent.\n\n## User request\n\nhello",
    "Quote: " + legacy,
  ]) {
    expect(autoIntakeUserText(prose)).toBe(prose);
  }
});

it("includes substantive coding delegation guidance only in the provider copy and preserves effort settings", () => {
  const text = "Build the multi-module sync refactor and verify edge cases.";
  const context = decodeContext(encodeContext(autoIntakeContext(text)!));
  const message = { text, role: "user", context };
  const provider = forAutoIntakeProvider(message);

  // Existing effort guidance remains intact.
  expect(provider.text).toContain(
    "Honor the user's explicit model and effort choices. For harder project work with no explicit effort, use Extra High when the worker's model supports it.",
  );

  // Substantive coding delegation workflow and guardrails.
  expect(provider.text).toContain("For substantive coding work");
  expect(provider.text).toContain("when project rules or the user authorize delegation");
  expect(provider.text).toContain(
    "Slub Business Astra owns the brief, constraints, and acceptance criteria",
  );
  expect(provider.text).toContain(
    "Astra uses delegate_task to start one Slub Business Sol lead explicitly authorized to split independent implementation and testing among Gemini Neon workers on Antigravity",
  );
  expect(provider.text).toContain("Sol integrates their work");
  expect(provider.text).toContain("Astra reviews, corrects, and verifies the result");
  expect(provider.text).toContain(
    "Include the plan and the source of its authorization in the Astra launch brief.",
  );
  expect(provider.text).toContain("This applies even on Extra High Astra.");
  expect(provider.text).toContain("Keep tiny or tightly coupled work local.");
  expect(provider.text).toContain(
    "Respect explicit model or effort choices, no-delegation instructions, and leaf assignments.",
  );
  expect(provider.text).toContain("Keep the selected model and effort.");
  expect(provider.text).toContain(
    "Report any unavailable required model or provider without switching.",
  );

  // Raw user text and stored history remain untouched.
  expect(provider.text.endsWith(`## User request\n\n${text}`)).toBe(true);
  expect(autoIntakeUserText(provider.text)).toBe(text);
  expect(resolveUserMessagePresentation(message).text).toBe(text);
  expect(JSON.stringify(message)).not.toContain("Slub Business Astra");
  expect(JSON.stringify(message)).not.toContain("Gemini Neon");
});
