import { BUILT_IN_THEMES, GROVE_THEME, THEME_COLOR_ROLES } from "@t3tools/shared/themePalettes";
import { expect, it } from "vite-plus/test";

import { wearShirt } from "../shirt/shirtTheme.ts";
import { makeSlubTheme } from "../slubTheme.ts";

const shirt = wearShirt(makeSlubTheme(GROVE_THEME));
const dark = shirt.variants?.dark;

it("keeps every colour role filled in light and dark", () => {
  expect(Object.keys(shirt.colors).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
  expect(Object.keys(dark ?? {}).toSorted()).toEqual([...THEME_COLOR_ROLES].toSorted());
});

it("puts the sidebar in olive, the reading area on paper and the send button in navy", () => {
  expect(shirt.colors.sidebar).toBe("#4b4433");
  expect(shirt.colors.canvas).toBe("#eeefe6");
  expect(shirt.colors.messageAction).toBe("#1f2933");
  expect(shirt.colors.messageActionForeground).toBe("#eee8d5");
  expect(dark?.canvas).toBe("#1e1d16");
  expect(dark?.chrome).toBe("#2c291d");
  expect(dark?.sidebar).toBe("#2c291d");
});

it("leaves no trace of the old green, and keeps signal colours", () => {
  for (const value of [...Object.values(shirt.colors), ...Object.values(dark ?? {})]) {
    const hue = Number(/ ([\d.]+)\)$/.exec(value)?.[1]);
    expect(hue >= 140 && hue <= 185, value).toBe(false);
  }
  expect(shirt.colors.error).toBe(makeSlubTheme(GROVE_THEME).colors.error);
});

it("dresses only the Slub theme", () => {
  for (const theme of BUILT_IN_THEMES)
    if (theme.id !== "slub") expect(wearShirt(theme)).toBe(theme);
});
