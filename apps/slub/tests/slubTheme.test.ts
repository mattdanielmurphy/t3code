import { GROVE_THEME, THEME_COLOR_ROLES } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";

import { makeSlubTheme, seedSlubTheme } from "../slubTheme.ts";

it("fills every colour role in light and dark from the icon's green and straw", () => {
  const theme = makeSlubTheme(GROVE_THEME);
  const dark = theme.variants?.dark;
  expect(Object.keys(theme.colors).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
  expect(Object.keys(dark ?? {}).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
  expect(theme.colors.accent).toBe("oklch(0.3305 0.0446 181.6)");
  // The sidebar is grey in both appearances, so coloured project icons stand out.
  for (const colors of [theme.colors, dark ?? {}])
    for (const [role, value] of Object.entries(colors))
      if (role.startsWith("sidebar")) expect(value, role).toMatch(/^oklch\([\d.]+ 0 0\)$/);
  expect(dark?.accent).toBe("oklch(0.8895 0.0868 98.5)");
  // No upstream green (hue 140-175) or pink text tint (hue 280-350) is left behind.
  for (const value of [...Object.values(theme.colors), ...Object.values(dark ?? {})]) {
    const hue = Number(/ ([\d.]+)\)$/.exec(value)?.[1]);
    expect((hue >= 140 && hue <= 175) || (hue >= 280 && hue <= 350), value).toBe(false);
  }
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

it("colours your message bubbles pale green in light and dark", () => {
  const theme = makeSlubTheme(GROVE_THEME);
  expect(theme.colors.messageSurface).toBe("#cfe9cc");
  expect(theme.variants?.dark?.messageSurface).toBe("#445542");
  expect(theme.variants?.dark?.messageForeground).toBe("#fff");
});
