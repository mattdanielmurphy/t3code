import type { ThemeAppearance, ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

// The Slub shirt (tmp/redesign/build5.mjs): olive herringbone sidebar, plain paper to read on,
// a navy send button. Palette: olive #4b4433, sage #8a816e, cream #d8cdb6, rose #b8857a,
// navy #1f2933, mauve #957b89; paper #eeefe6 / #1e1d16, dark shell #2c291d.
// Error, warning and search-match colours stay the base theme's: they are signals, not fabric.
const CREAM_INK = "#eee8d5";
const NAVY = "#1f2933";

const LIGHT = {
  ink: "#25241a",
  muted: "#77745d",
  paper: "#eeefe6",
  field: "#f6f6ef",
  line: "#dadbcc",
  edge: "#cfd0c0",
};

const DARK = {
  ink: "#ebe5d3",
  muted: "#9a937a",
  paper: "#1e1d16",
  shell: "#2c291d",
  field: "#27251c",
  line: "#3b382b",
  edge: "#4a4636",
};

const SHIRT: Record<ThemeAppearance, Partial<ThemeColors>> = {
  light: {
    canvas: LIGHT.paper,
    chrome: LIGHT.paper,
    toolbar: LIGHT.paper,
    toolbarForeground: LIGHT.ink,
    toolbarBorder: LIGHT.line,
    toolbarControl: LIGHT.field,
    toolbarControlForeground: LIGHT.ink,
    toolbarControlHover: LIGHT.line,
    surface: LIGHT.paper,
    surfaceRaised: LIGHT.field,
    surfaceOverlay: LIGHT.field,
    text: LIGHT.ink,
    textMuted: LIGHT.muted,
    border: LIGHT.line,
    input: LIGHT.edge,
    focus: NAVY,
    accent: NAVY,
    accentForeground: CREAM_INK,
    secondary: LIGHT.line,
    secondaryForeground: LIGHT.ink,
    muted: "#e5e6da",
    mutedForeground: LIGHT.muted,
    placeholder: LIGHT.muted,
    secondaryLabel: LIGHT.muted,
    iconMuted: LIGHT.muted,
    update: NAVY,
    updateForeground: NAVY,
    updateSurface: LIGHT.line,
    accentSurface: LIGHT.line,
    accentSurfaceForeground: LIGHT.ink,
    messageSurface: "#dfe0cb",
    messageForeground: LIGHT.ink,
    messageAction: NAVY,
    messageActionForeground: CREAM_INK,
    messageActionHover: "#2b3a49",
    codeBackground: LIGHT.field,
    codeForeground: LIGHT.ink,
    sidebar: "#4b4433",
    sidebarForeground: CREAM_INK,
    sidebarMutedForeground: "#b5ac90",
    sidebarControlSurface: "#ece5d021",
    sidebarRowHover: "#ece5d014",
    sidebarRowActive: "#ece5d021",
    sidebarRowSelected: "#ece5d021",
    sidebarBorder: "#ece5d029",
    terminalBackground: LIGHT.paper,
    terminalForeground: LIGHT.ink,
    terminalCursor: NAVY,
    terminalSelection: "#dfe0cb",
    terminalScrollbar: LIGHT.edge,
    terminalScrollbarHover: "#b9b9a6",
  },
  dark: {
    canvas: DARK.paper,
    chrome: DARK.shell,
    toolbar: DARK.shell,
    toolbarForeground: DARK.ink,
    toolbarBorder: "#33312680",
    toolbarControl: DARK.field,
    toolbarControlForeground: DARK.ink,
    toolbarControlHover: DARK.line,
    surface: DARK.paper,
    surfaceRaised: DARK.field,
    surfaceOverlay: DARK.field,
    text: DARK.ink,
    textMuted: DARK.muted,
    border: "#33312680",
    input: DARK.line,
    focus: "#d8cdb6",
    accent: "#d8cdb6",
    accentForeground: NAVY,
    secondary: DARK.line,
    secondaryForeground: DARK.ink,
    muted: DARK.field,
    mutedForeground: DARK.muted,
    placeholder: DARK.muted,
    secondaryLabel: DARK.muted,
    iconMuted: DARK.muted,
    update: "#d8cdb6",
    updateForeground: "#d8cdb6",
    updateSurface: DARK.line,
    accentSurface: DARK.line,
    accentSurfaceForeground: DARK.ink,
    messageSurface: "#3a3829",
    messageForeground: DARK.ink,
    messageAction: "#2b3a49",
    messageActionForeground: "#e6e9ec",
    messageActionHover: NAVY,
    codeBackground: DARK.field,
    codeForeground: DARK.ink,
    sidebar: DARK.shell,
    sidebarForeground: CREAM_INK,
    sidebarMutedForeground: "#a1987d",
    sidebarControlSurface: "#ece5d01a",
    sidebarRowHover: "#ece5d012",
    sidebarRowActive: "#ece5d01a",
    sidebarRowSelected: "#ece5d01a",
    sidebarBorder: "#ece5d01c",
    terminalBackground: DARK.paper,
    terminalForeground: DARK.ink,
    terminalCursor: "#d8cdb6",
    terminalSelection: "#3a3829",
    terminalScrollbar: DARK.edge,
    terminalScrollbarHover: "#5d5845",
  },
};

const dress = (colors: ThemeColors, appearance: ThemeAppearance): ThemeColors => ({
  ...colors,
  ...SHIRT[appearance],
});

/**
 * Dresses the Slub theme in the shirt. Only the web client wears it for now (overrides.json), so
 * the alpha window can try it without a full app update; roles it does not name keep the base's.
 */
export function wearShirt(theme: ThemeDefinition): ThemeDefinition {
  if (theme.id !== "slub") return theme;
  const other: ThemeAppearance = theme.appearance === "light" ? "dark" : "light";
  const variant = theme.variants?.[other];
  return {
    ...theme,
    colors: dress(theme.colors, theme.appearance),
    ...(variant ? { variants: { ...theme.variants, [other]: dress(variant, other) } } : {}),
  };
}
