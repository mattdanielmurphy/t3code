import type { ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

// Keep the hierarchy of the base theme, including its semantic warning and search colors.
// Project color belongs to the conversation, never to the global theme.
function neutralColors(colors: ThemeColors): ThemeColors {
  const next = { ...colors };
  for (const role of Object.keys(colors) as (keyof ThemeColors)[]) {
    if (/^(error|warning|searchMatch)/.test(role)) continue;
    next[role] = colors[role].replace(/^oklch\(([\d.]+) [\d.]+ [\d.]+\)$/, "oklch($1 0 0)");
  }
  return next;
}

export function makeSlubTheme(base: ThemeDefinition): ThemeDefinition {
  const other = base.appearance === "light" ? "dark" : "light";
  const variant = base.variants?.[other];
  return {
    id: "slub",
    label: "Slub",
    appearance: base.appearance,
    colors: neutralColors(base.colors),
    ...(variant ? { variants: { [other]: neutralColors(variant) } } : {}),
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
