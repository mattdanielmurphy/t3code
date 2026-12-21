import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { ProviderAdapterV2RuntimePolicy } from "../../../packages/provider-core/src/server/ProviderAdapter.ts";
import { buildCodexTurnStartParams } from "../../server/src/orchestration-v2/Adapters/CodexAdapterV2.ts";
import { CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES } from "../../server/src/provider/CodexDeveloperInstructions.ts";

const slubBusiness = "codex_slub_business_native";
const astra = "gpt-6.3-astra";
const request = {
  type: "text",
  text: "  Implement the project brief.\n\nKeep this wording.  ",
} as const;

function buildTurn(instanceId: string, model: string, hasT3Mcp: boolean) {
  return Effect.runPromise(
    buildCodexTurnStartParams({
      nativeThreadId: "project-thread",
      codexInput: [request],
      runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
        cwd: "/workspace",
        interactionMode: "default",
        runtimeMode: "full-access",
      }),
      modelSelection: {
        instanceId: ProviderInstanceId.make(instanceId),
        model,
        options: [{ id: "reasoningEffort", value: "xhigh" }],
      },
      hasT3Mcp,
    }),
  );
}

it("sends delegation guidance to a Slub Business Astra worker even if the brief omits it", async () => {
  const turn = await buildTurn(slubBusiness, astra, true);
  const guidance = turn.additionalContext?.slub_astra_delegation;

  expect(guidance?.kind).toBe("application");
  expect(guidance?.value).toContain("project rules or the user authorize delegation");
  expect(guidance?.value).toContain("one Slub Business Sol lead");
  expect(guidance?.value).toContain("Pass this check to the lead");
  expect(guidance?.value).toContain("both five-hour and weekly limits");
  expect(guidance?.value).toContain("exhausted or cannot be verified, skip the launch");
  expect(guidance?.value).toContain("Gemini Neon workers on Antigravity");
  expect(guidance?.value).toContain("Astra reviews, corrects, and verifies the result");
  expect(guidance?.value).toContain("even on Extra High");
  expect(guidance?.value).toContain("no-delegation instructions, and leaf assignments");
  expect(Buffer.byteLength(guidance?.value ?? "", "utf8")).toBeLessThanOrEqual(
    CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
  );
  expect(turn.model).toBe(astra);
  expect(turn.effort).toBe("xhigh");
  expect(turn.collaborationMode?.settings.reasoning_effort).toBe("xhigh");
  expect(turn.input).toEqual([request]);
});

it.each([
  ["codex", astra, true],
  [slubBusiness, "gpt-6.2-sol", true],
  [slubBusiness, astra, false],
] as const)(
  "omits the guidance for %s using %s with orchestration %s",
  async (id, model, hasT3Mcp) => {
    const turn = await buildTurn(id, model, hasT3Mcp);
    expect(turn.additionalContext?.slub_astra_delegation).toBeUndefined();
    expect(turn.effort).toBe("xhigh");
    expect(turn.input).toEqual([request]);
  },
);
