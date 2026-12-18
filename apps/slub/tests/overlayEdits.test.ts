import { expect, test } from "vitest";

import { brokenOverlayEdits } from "../scripts/checkOverlayEdits.ts";

test("every exact overlay edit still applies to its upstream file", () => {
  expect(brokenOverlayEdits()).toEqual([]);
});
