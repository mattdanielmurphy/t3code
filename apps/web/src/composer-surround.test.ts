import { describe, expect, it } from "vite-plus/test";

import { surroundCloserFor } from "./composer-surround";

describe("surroundCloserFor", () => {
  it.each([
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
    ['"', '"'],
    ["`", "`"],
    ["*", "*"],
    ["_", "_"],
    ["~", "~"],
  ])("wraps with %s…%s", (open, close) => {
    expect(surroundCloserFor(open, "x", "y")).toBe(close);
  });

  it("leaves other typed characters to replace the selection", () => {
    expect(surroundCloserFor("a", "", "")).toBeNull();
  });

  it.each([
    ["", "", "'"],
    [" ", ".", "'"],
    ["d", " ", null],
    [" ", "t", null],
    ["é", "", null],
  ])(
    "wraps with an apostrophe only on whole words (before %j, after %j)",
    (before, after, closer) => {
      expect(surroundCloserFor("'", before, after)).toBe(closer);
    },
  );
});
