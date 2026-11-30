import { expect, it } from "vite-plus/test";

import { providerIconIsRedundant } from "../sharedProvider.ts";

it("hides the icon when every row uses the same provider", () => {
  expect(providerIconIsRedundant([["claude"], ["claude"], ["claude"]])).toBe(true);
});

it("hides the icon for an empty or single-row list", () => {
  expect(providerIconIsRedundant([])).toBe(true);
  expect(providerIconIsRedundant([["codex"]])).toBe(true);
});

it("shows icons when rows mix providers", () => {
  expect(providerIconIsRedundant([["claude"], ["codex"]])).toBe(false);
});

it("counts a handed-off thread's earlier providers as mixed", () => {
  expect(providerIconIsRedundant([["claude"], ["codex", "claude"]])).toBe(false);
});
