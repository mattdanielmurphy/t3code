import { expect, it } from "vite-plus/test";
import {
  ROLLING_CATCH_UP_MAX_LINES,
  ROLLING_CATCH_UP_MAX_TOTAL_CHARS,
  summarizeRollingCatchUp,
} from "./rollingCatchUp.logic";

it("gives two finished jobs more room per job than fifteen", () => {
  const jobs = Array.from({ length: 15 }, (_, i) => ({
    kind: "delegate" as const,
    text: `Task ${i + 1} finished. ${"Checked distinct changes against the reference. ".repeat(4)}`,
    updatedAt: new Date(i * 1000).toISOString(),
  }));
  const early = summarizeRollingCatchUp(jobs.slice(0, 2));
  const late = summarizeRollingCatchUp(jobs);
  expect(early.join("").length / 2).toBeGreaterThan(late.join("").length / 15);
  expect(late.length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_LINES);
  expect(late.join("").length).toBeLessThanOrEqual(ROLLING_CATCH_UP_MAX_TOTAL_CHARS);
  expect(late.join(" ")).toContain("Task 15");
});
