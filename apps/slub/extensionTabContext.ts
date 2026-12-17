import type { OrchestrationMessageContext } from "@t3tools/contracts";

/** Live tab metadata belongs to the provider copy, with no visible message or context chip. */
export function withExtensionTabForProvider(
  context: OrchestrationMessageContext | undefined,
  text: string,
): string {
  const note = context && "slubExtensionTab" in context ? context.slubExtensionTab : undefined;
  return typeof note === "string" ? `${text}\n\n${note}` : text;
}
