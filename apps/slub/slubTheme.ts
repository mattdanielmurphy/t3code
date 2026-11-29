import type { ThemeAppearance, ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

/** The two colours of the Slub icon (assets/icon.svg): the tile green and the thread straw. */
const GREEN = { l: 0.3305, c: 0.0446, h: 181.6 };
const STRAW = { l: 0.8895, c: 0.0868, h: 98.5 };
const oklch = (l: number, c: number, h: number) => `oklch(${l} ${c} ${h})`;
const ICON_GREEN = oklch(GREEN.l, GREEN.c, GREEN.h);
const ICON_STRAW = oklch(STRAW.l, STRAW.c, STRAW.h);

// Your own message bubbles: Mattinee's pale green bean and its text colour.
const BEAN = {
  light: { messageSurface: "#cfe9cc", messageForeground: "#2a3528" },
  dark: { messageSurface: "#445542", messageForeground: "#fff" },
};

const PINNED: Record<ThemeAppearance, Partial<Record<keyof ThemeColors, string>>> = {
  light: {
    accent: ICON_GREEN,
    focus: ICON_GREEN,
    update: ICON_GREEN,
    terminalCursor: ICON_GREEN,
    accentForeground: ICON_STRAW,
    messageAction: ICON_GREEN,
    messageActionHover: oklch(0.27, 0.04, GREEN.h),
    messageActionForeground: ICON_STRAW,
    ...BEAN.light,
  },
  dark: {
    accent: ICON_STRAW,
    focus: ICON_STRAW,
    update: ICON_STRAW,
    terminalCursor: ICON_STRAW,
    accentForeground: oklch(0.22, 0.035, GREEN.h),
    messageAction: ICON_STRAW,
    messageActionHover: oklch(0.84, 0.085, STRAW.h),
    messageActionForeground: oklch(0.22, 0.035, GREEN.h),
    ...BEAN.dark,
  },
};

function recolour(value: string, appearance: ThemeAppearance) {
  const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (!match) return value;
  const [l, c, h] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // The base theme's greens move to the icon's green; dark surfaces get richer so they read as that green.
  if (h >= 140 && h <= 175)
    return oklch(l, appearance === "dark" && l < 0.5 ? +(c * 1.5).toFixed(4) : c, GREEN.h);
  // Its pink-tinted text becomes straw-tinted when light and green-tinted when dark.
  if (h >= 280 && h <= 350)
    return l >= 0.8 ? oklch(l, Math.max(c, 0.02), STRAW.h) : oklch(l, c, GREEN.h);
  return value;
}

// The sidebar stays grey so coloured project icons stand out against it.
function neutral(value: string) {
  const match = /^oklch\(([\d.]+) [\d.]+ [\d.]+\)$/.exec(value);
  return match ? oklch(Number(match[1]), 0, 0) : value;
}

function recolourAll(colors: ThemeColors, appearance: ThemeAppearance): ThemeColors {
  const next = { ...colors };
  for (const role of Object.keys(colors) as (keyof ThemeColors)[])
    next[role] = role.startsWith("sidebar")
      ? neutral(colors[role])
      : (PINNED[appearance][role] ?? recolour(colors[role], appearance));
  return next;
}

/**
 * The Slub theme: the upstream green theme re-tinted to the icon's green and straw. Deriving it
 * keeps every colour role filled when upstream adds one.
 */
export function makeSlubTheme(base: ThemeDefinition): ThemeDefinition {
  const other: ThemeAppearance = base.appearance === "light" ? "dark" : "light";
  const variant = base.variants?.[other];
  return {
    id: "slub",
    label: "Slub",
    appearance: base.appearance,
    colors: recolourAll(base.colors, base.appearance),
    ...(variant ? { variants: { [other]: recolourAll(variant, other) } } : {}),
  };
}

const SEEDED_KEY = "slub:theme-seeded:v1";

/** Picks the Slub theme once, following the system appearance; later choices in Settings stick. */
export function seedSlubTheme(storage: Pick<Storage, "getItem" | "setItem">) {
  if (storage.getItem(SEEDED_KEY) !== null) return false;
  storage.setItem("t3code:theme", "slub");
  if (storage.getItem("t3code:theme-appearance-mode") === null)
    storage.setItem("t3code:theme-appearance-mode", "system");
  storage.setItem(SEEDED_KEY, "1");
  return true;
}
