import type { ReactNode } from "react";

import { cn } from "../web/src/lib/utils";

/**
 * Classes for each button inside the chip: the same neutral surface roles as the Settle pill beside
 * Send (`bg-message-action`), never the accent, for hover and for the open picker or menu.
 */
export const modelChipPartClassName =
  "hover:bg-message-action/20 data-pressed:bg-message-action/20 data-popup-open:bg-message-action/20";

/**
 * One visual box around the composer's model picker and thinking level. Each stays its own button
 * (its own hit area and menu); hovering or opening either lights the whole box, and the model icon's
 * reveal treats the box as its hover target, so the name slides out between the icon and the level.
 */
export function SlubModelChip(props: { children: ReactNode; className?: string }) {
  return (
    <div
      data-slub-model-chip="true"
      className={cn(
        "flex min-w-0 shrink items-center rounded-(--control-radius) hover:bg-message-action/16 has-[[data-popup-open]]:bg-message-action/16",
        "[&>button:not(:last-child)]:rounded-e-none [&>button:not(:first-child)]:rounded-s-none",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}
