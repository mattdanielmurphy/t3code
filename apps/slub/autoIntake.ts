import type { OrchestrationMessageContext } from "@t3tools/contracts";
import { isTriagePrompt } from "@t3tools/shared/triagePrompt";
import { astraDelegationInstructions } from "./astraDelegationContext";

// Exact prefix stored by older clients. Keep it stable even if routing advice changes.
const intakeOpening = `You are Slub Code's Auto intake agent. Choosing Auto authorizes you to route this request and start the project threads it needs.

Read the complete request and its attachments before routing. Identify each distinct task and keep related details and corrections together. Use t3_project_list to look up the actual projects. A project mentioned as a source, example, or dependency is not automatically the destination. When a passage says it was already sent to a tagged project, skip it.

`;
const launchInstructions = `use t3_thread_launch with the destination projectId and message. Preserve the user's wording, constraints, dependencies, and relevant evidence. If the evidence can't be copied into a launch, include a link to this original thread and say what to inspect. Give each launch a stable clientRequestId and reuse it if the reply is lost. If the user asks for work that genuinely needs a new project, use t3_project_create and launch there. Ask a focused question if creating or choosing a project depends on a decision you cannot infer.`;
const initialInstructions = `${intakeOpening}For each separate piece of work, ${launchInstructions} Answer simple questions here when they need no project work. Honor any request to queue something for later. Report each launched thread by its returned link and explain any item that still needs attention.

## User request

`;
const intakeInstructions = `${intakeOpening}Answer quick requests here when they need no project work. Honor any request to queue something for later. If the user is continuing work in an identified project thread, send the follow-up to that thread with t3_thread_send. For each separate piece of new project work, ${launchInstructions}

Honor the user's explicit model and effort choices. For harder project work with no explicit effort, use Extra High when the worker's model supports it. Report each launched thread by the link returned by t3_thread_launch and explain any item that still needs attention. Keep this intake thread open while there are unresolved items.

## User request

`;

// Older clients stored this copy, which told agents to pin the threads they start. Pins are yours now (2026-12-17).
const pinningIntakeInstructions = intakeInstructions.replace(
  "Report each launched thread by the link",
  "Pin each thread you start with t3_thread_organize using action pin and the returned threadId. Report each launched thread by the link",
);

/** Never infer routing from user prose or an ordinary Markdown heading. */
export function autoIntakeUserText(text: string): string {
  if (!text.startsWith(intakeOpening)) return text;
  for (const prefix of [
    intakeInstructions,
    pinningIntakeInstructions,
    initialInstructions,
    legacyProviderInstructions,
    providerInstructions,
  ]) {
    if (text.startsWith(prefix)) return text.slice(prefix.length);
  }
  return text;
}

export function autoIntakeContext(
  text: string,
  context?: OrchestrationMessageContext,
): OrchestrationMessageContext | undefined {
  if (isTriagePrompt(text)) return context;
  const marked = { version: 1 as const, records: [], ...context, slubAutoIntake: true as const };
  return marked;
}

// Keep the original provider copy recognizable in older entries.
const routingAdvice = `Keep routing instructions, tool names and background rules out of the answer. Say what happened in plain language. Explain a project rule only when it changes the result, and say where it applies.

When someone wants to resume a Claude chat, distinguish local Claude Code threads from Claude.ai chats. Check available history before saying what you found. If a web chat is missing, explain that Claude sign-in, chat history, and individual connections such as Asana are separate. Offer "Continue a Claude chat" from search. Never infer that sign-in or a connector failed from a missing chat.`;

const legacyProviderInstructions = intakeInstructions.replace(
  "## User request",
  routingAdvice + "\n\n## User request",
);

const delegationAdvice = `${astraDelegationInstructions}

Include the plan and the source of its authorization in the Astra launch brief.`;

const providerInstructions = legacyProviderInstructions.replace(
  "## User request",
  delegationAdvice + "\n\n## User request",
);

/** Only the provider copy carries instructions. The message in history remains editable verbatim. */
export function forAutoIntakeProvider<
  T extends { readonly text: string; readonly context?: OrchestrationMessageContext | undefined },
>(message: T): T {
  if (
    !message.context ||
    !("slubAutoIntake" in message.context) ||
    message.context.slubAutoIntake !== true
  )
    return message;
  return {
    ...message,
    text: providerInstructions + (message.text || "Triage the attached material."),
  };
}
