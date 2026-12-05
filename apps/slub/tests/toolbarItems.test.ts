import { describe, expect, it } from "vite-plus/test";
import { isDefaultToolbar, resolveToolbarVisibility, setToolbarItem } from "../toolbarItems.ts";

describe("toolbar items", () => {
  it("hides thread details and shows the rest by default", () => {
    const visibility = resolveToolbarVisibility({});
    expect(visibility).toEqual({
      feedback: true,
      threadDetails: false,
      terminal: true,
      rightPanel: true,
    });
    expect(isDefaultToolbar(visibility)).toBe(true);
  });

  it("stores only choices that differ from the default", () => {
    const shown = setToolbarItem({}, "threadDetails", true);
    expect(shown).toEqual({ threadDetails: true });
    expect(resolveToolbarVisibility({ slubToolbarItems: shown }).threadDetails).toBe(true);
    expect(setToolbarItem({ slubToolbarItems: shown }, "threadDetails", false)).toEqual({});
    expect(setToolbarItem({}, "feedback", false)).toEqual({ feedback: false });
  });

  it("keeps ids it does not know", () => {
    expect(setToolbarItem({ slubToolbarItems: { future: true } }, "terminal", false)).toEqual({
      future: true,
      terminal: false,
    });
  });
});
