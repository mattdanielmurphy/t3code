import type { ReactNode } from "react";

import { cn } from "../web/src/lib/utils";

/**
 * Classes for each button inside the chip: the same neutral surface roles as the Settle pill beside
 * Send (`bg-message-action`), never the accent, for hover and for the open picker or menu.
 */
export const modelChipPartClassName =
  "hover:bg-message-action/20 data-pressed:bg-message-action/20 data-popup-open:bg-message-action/20";

/** The level button: its label ends as far from the box's edge as the icon starts from the other. */
export const modelChipLevelClassName = `ps-1 pe-2 ${modelChipPartClassName}`;

/**
 * The model and level keep separate buttons. The model's grid column reserves room for its icon
 * while the reveal animates, and the level always gets its full width.
 */
export function SlubModelChip(props: { children: ReactNode; className?: string }) {
  return (
    <div
      data-slub-model-chip="true"
      className={cn(
        "grid min-w-min shrink auto-cols-max grid-flow-col grid-cols-[minmax(3.25rem,max-content)] items-center rounded-(--control-radius) hover:bg-message-action/16 has-[[data-popup-open]]:bg-message-action/16",
        // The icon, its padding and its border.
        "has-[>button:nth-of-type(2)]:grid-cols-[minmax(1.875rem,max-content)]",
        // of-type, not child: an open menu puts focus-guard spans beside its button.
        "[&>button:not(:last-of-type)]:rounded-e-none [&>button:not(:first-of-type)]:rounded-s-none",
        // The model button hugs its icon, so the resting icon sits beside the level like the mic does.
        "[&>button:first-of-type:not(:last-of-type)]:min-w-0 [&>button:first-of-type:not(:last-of-type)]:justify-start [&>button:first-of-type:not(:last-of-type)]:overflow-hidden [&>button:first-of-type:not(:last-of-type)]:pe-1",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}
