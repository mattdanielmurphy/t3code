import type { CSSProperties } from "react";

/**
 * Spacing units a docked picker is never shorter than, so the effort column beside the list
 * always has room for its levels.
 */
const FLOOR_UNITS = 56;
const MAX_UNITS = 86.5;
/** Room the popup keeps below the columns for its footer. */
const FOOTER_ROOM = "6rem";

/**
 * Min-height for the docked model list: as tall as its tallest tab (so switching tabs never
 * resizes the popup), at least `FLOOR_UNITS` and at most `MAX_UNITS`, and never taller than the
 * window leaves room for. Taller lists scroll inside it.
 */
export function slubDockedPickerMinHeight(contentUnits: number) {
  const fit = `min(calc(var(--spacing) * ${contentUnits} + 1px), calc(var(--spacing) * ${MAX_UNITS}))`;
  return `min(max(calc(var(--spacing) * ${FLOOR_UNITS}), ${fit}), calc(var(--available-height, 100vh) - ${FOOTER_ROOM}))`;
}

export function slubDockedPickerStyle(contentUnits: number) {
  return { "--slub-fit-height": slubDockedPickerMinHeight(contentUnits) } as CSSProperties;
}
