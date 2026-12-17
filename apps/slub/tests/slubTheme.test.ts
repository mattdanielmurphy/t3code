import { GROVE_THEME, THEME_COLOR_ROLES } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";

import { makeSlubTheme, seedSlubTheme } from "../slubTheme.ts";

import { ProjectIconColor } from "@t3tools/contracts";
import { themeColorToNativeColor, themeColorContrastRatio } from "../../mobile/src/lib/mobileTheme";
import { threadColors, closestSwatch, needsIconSample } from "../projectThread";

it("keeps the shell neutral in both appearances and preserves semantic colors", () => {
  const theme = makeSlubTheme(GROVE_THEME);
  for (const colors of [theme.colors, theme.variants!.dark!]) {
    expect(Object.keys(colors).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
    for (const [role, value] of Object.entries(colors)) {
      if (!/^(error|warning|searchMatch)/.test(role))
        expect(value, role).toMatch(/^oklch\([\d.]+ 0 0\)$/);
    }
    expect(colors.error).not.toMatch(/ 0 0\)$/);
  }
});

it("keeps text legible for all icon colors in either appearance", () => {
  for (const mode of ["light", "dark"] as const) {
    for (const color of ProjectIconColor.literals) {
      const c = threadColors(color, mode);
      for (const [bg, fg] of [
        [c.messageSurface, c.messageForeground],
        [c.messageAction, c.messageActionForeground],
        [c.messageActionHover, c.messageActionForeground],
        [c.canvas, c.messageAction],
        [c.surfaceRaised, c.messageAction],
      ] as const) {
        expect(
          themeColorContrastRatio(themeColorToNativeColor(bg), themeColorToNativeColor(fg)),
          color,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

it("uses picker swatches for images and skips the shared green glyph tile", () => {
  expect(closestSwatch(255, 0, 0)).toBe("red");
  expect(closestSwatch(0, 130, 129)).toBe("teal");
  expect(closestSwatch(105, 103, 104)).toBeNull();
  expect(needsIconSample({ faviconPath: "/home/project-icons/example.svg" })).toBe(false);
  expect(needsIconSample({ faviconPath: "app.png" })).toBe(true);
});

it("picks the Slub theme once and never overrides a later choice", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  seedSlubTheme(storage);
  expect(store.get("t3code:theme")).toBe("slub");
  expect(store.get("t3code:theme-appearance-mode")).toBe("system");
  store.set("t3code:theme", "ocean");
  seedSlubTheme(storage);
  expect(store.get("t3code:theme")).toBe("ocean");
});
