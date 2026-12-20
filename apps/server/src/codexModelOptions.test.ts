import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { ProviderInstanceId } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";

import { getCodexServiceTierOptionValue } from "./codexModelOptions.ts";
import { applyStandardRateFast } from "./provider/CodexProvider.ts";

it("keeps legacy persisted fast mode selections working", () => {
  const selection = createModelSelection(ProviderInstanceId.make("codex"), "gpt-5.4", [
    { id: "fastMode", value: true },
  ]);

  assert.equal(getCodexServiceTierOptionValue(selection), "fast");
});

const instanceId = ProviderInstanceId.make("codex");
const policy = { standardRateFastWorkspaceId: "workspace-a" };
const snapshot = {
  nativeUsage: true,
  account: {
    account: {
      type: "chatgpt",
      email: "speed-check@fixture.invalid",
      planType: "self_serve_business_prolite",
    },
    requiresOpenaiAuth: true,
  },
  rateLimits: {
    accountId: "workspace-a",
    snapshot: { planType: "self_serve_business_prolite" },
    resetCredits: null,
  },
} as const;
const serviceTier = {
  id: "serviceTier",
  label: "Service Tier",
  type: "select",
  currentValue: "priority",
  options: [
    { id: "default", label: "Standard" },
    { id: "priority", label: "Fast", description: "2x speed, increased usage", isDefault: true },
    { id: "ultrafast", label: "Ultrafast" },
  ],
} as const;
const model = {
  slug: "gpt-6.3-astra",
  name: "GPT-6.3 Astra",
  isCustom: false,
  capabilities: { optionDescriptors: [serviceTier] },
};
const selection = (tier?: string) =>
  createModelSelection(instanceId, model.slug, tier ? [{ id: "serviceTier", value: tier }] : []);

it("only offers catalog Fast at the Standard rate on the verified native Business workspace", () => {
  using now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-31T23:59:59Z"));
  const models = [model];
  const scoped = applyStandardRateFast(models, policy.standardRateFastWorkspaceId, snapshot);
  assert.deepStrictEqual(scoped[0]?.capabilities?.optionDescriptors, [
    {
      ...serviceTier,
      options: [
        { id: "default", label: "Standard", isDefault: false },
        {
          id: "priority",
          label: "Fast",
          isDefault: true,
          description: "1.5× speed · No extra cost until Jan 1 UTC",
        },
      ],
    },
  ]);
  assert.equal(getCodexServiceTierOptionValue(selection(), policy, scoped), "priority");
  assert.equal(getCodexServiceTierOptionValue(selection("default"), policy, scoped), "default");
  assert.equal(getCodexServiceTierOptionValue(selection("ultrafast"), policy, scoped), "default");
  const legacy = createModelSelection(instanceId, model.slug, [{ id: "fastMode", value: true }]);
  assert.equal(getCodexServiceTierOptionValue(legacy, policy, scoped), "priority");
  const standard = applyStandardRateFast(
    [
      {
        ...model,
        capabilities: { optionDescriptors: [{ ...serviceTier, currentValue: "default" }] },
      },
    ],
    policy.standardRateFastWorkspaceId,
    snapshot,
  );
  assert.equal(getCodexServiceTierOptionValue(selection(), policy, standard), "default");

  now.mockReturnValue(Date.parse("2027-01-01T00:00:00Z"));
  for (const saved of [selection(), selection("priority"), selection("fast"), legacy]) {
    assert.equal(getCodexServiceTierOptionValue(saved, policy, scoped), "default");
  }
  assert.deepStrictEqual(
    applyStandardRateFast(models, policy.standardRateFastWorkspaceId, snapshot)[0]?.capabilities
      ?.optionDescriptors,
    [],
  );
  assert.equal(applyStandardRateFast(models, undefined, snapshot), models);
  assert.equal(getCodexServiceTierOptionValue(selection("priority")), "priority");
  assert.equal(getCodexServiceTierOptionValue(selection()), undefined);
});

it("fails closed on missing evidence, a changed workspace, a different plan, or a custom endpoint", () => {
  using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-19T18:00:00Z"));
  for (const probe of [
    { ...snapshot, nativeUsage: false },
    { nativeUsage: true, account: snapshot.account },
    { ...snapshot, rateLimits: { failure: "timeout" } },
    { ...snapshot, rateLimits: { ...snapshot.rateLimits, accountId: "workspace-b" } },
    { ...snapshot, rateLimits: { ...snapshot.rateLimits, snapshot: { planType: "pro" } } },
    { ...snapshot, account: { account: { type: "apiKey" as const }, requiresOpenaiAuth: true } },
  ]) {
    const scoped = applyStandardRateFast([model], policy.standardRateFastWorkspaceId, probe);
    assert.deepStrictEqual(scoped[0]?.capabilities?.optionDescriptors, []);
    assert.equal(getCodexServiceTierOptionValue(selection("priority"), policy, scoped), "default");
    assert.equal(getCodexServiceTierOptionValue(selection(), policy, scoped), "default");
  }
  assert.equal(getCodexServiceTierOptionValue(selection("priority"), policy, []), "default");
});
