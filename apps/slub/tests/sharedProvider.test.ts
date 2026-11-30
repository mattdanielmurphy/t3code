import { expect, it } from "vite-plus/test";

import { providerIconIsRedundant, usualProvider } from "../sharedProvider.ts";

it("picks the provider most rows run on alone", () => {
  expect(usualProvider([["claude"], ["claude"], ["codex"], ["codex", "claude"]])).toBe("claude");
  expect(usualProvider([])).toBeNull();
});

it("hides the icon on rows that use only the usual provider", () => {
  expect(providerIconIsRedundant(["claude"], "claude")).toBe(true);
});

it("keeps the icon on exceptions, so one Codex thread doesn't bring back every Claude icon", () => {
  const usual = usualProvider([["claude"], ["claude"], ["codex"]]);
  expect(providerIconIsRedundant(["claude"], usual)).toBe(true);
  expect(providerIconIsRedundant(["codex"], usual)).toBe(false);
  expect(providerIconIsRedundant(["codex", "claude"], usual)).toBe(false);
});
