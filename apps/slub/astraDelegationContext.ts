import type { ModelSelection } from "@t3tools/contracts";

export const astraDelegationInstructions = `For substantive coding work when project rules or the user authorize delegation, Slub Business Astra owns the brief, constraints, and acceptance criteria. Astra uses delegate_task to start one Slub Business Sol lead explicitly authorized to split independent implementation and testing among Gemini Neon workers on Antigravity. Assign clear ownership and checks. Sol integrates their work. Astra reviews, corrects, and verifies the result.

This applies even on Extra High Astra. Keep tiny or tightly coupled work local. Respect explicit model or effort choices, no-delegation instructions, and leaf assignments. Keep the selected model and effort. Check model availability with orchestrator_capabilities. Before launching a lead or workers, verify remaining quota for the selected account and model family. Pass this check to the lead. For Antigravity Gemini, check both five-hour and weekly limits with the matching profile’s agy usage --json. If quota is exhausted or cannot be verified, skip the launch and report the block. Recheck after reset. Report any unavailable required model or provider without switching.`;

/** A project thread can arrive without Auto intake's routing advice. */
export function slubAstraDelegationContext(selection: ModelSelection) {
  if (
    selection.instanceId !== "codex_slub_business_native" ||
    !/\bastra\b/i.test(selection.model)
  ) {
    return undefined;
  }
  return {
    slub_astra_delegation: { kind: "application" as const, value: astraDelegationInstructions },
  };
}
