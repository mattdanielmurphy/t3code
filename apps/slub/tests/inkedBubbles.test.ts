import { expect, it } from "vite-plus/test";

import { inkedBubblePaths } from "../inkedBubbles.ts";

it("gives each message its own stable hand-cut shape", () => {
  const a = inkedBubblePaths(300, 60, "entry-1");
  expect(inkedBubblePaths(300, 60, "entry-1")).toEqual(a);
  expect(inkedBubblePaths(300, 60, "entry-2").fill).not.toBe(a.fill);
  // The ink ring is two closed outlines (outer then inner) filled even-odd.
  expect(a.ink.match(/Z/g)).toHaveLength(2);
});

it("keeps the shape inside sensible bounds for tall messages", () => {
  const { fill } = inkedBubblePaths(500, 900, "tall");
  const numbers = fill.match(/-?[\d.]+/g)!.map(Number);
  expect(Math.min(...numbers)).toBeGreaterThan(-12);
  expect(Math.max(...numbers)).toBeLessThan(912);
});
