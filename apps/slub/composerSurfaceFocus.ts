import type { MouseEvent } from "react";

// Leave the editor in charge of native caret placement, selections and inline chips.
// Controls (including nested icons) and portalled menus own their own mouse events.
const interactive = [
  "[contenteditable]",
  "button",
  "a[href]",
  "input",
  "textarea",
  "select",
  "label",
  "summary",
  "[tabindex]",
  '[draggable="true"]',
  '[role]:not([role="group"])',
].join(",");

export function focusComposerBackground(
  event: MouseEvent<HTMLDivElement>,
  editor: { focus(): void } | null,
) {
  const { currentTarget: surface, target } = event;
  if (
    !editor ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    !(target instanceof HTMLElement) ||
    !surface.contains(target) ||
    surface.contains(target.closest(interactive))
  )
    return;

  const input = surface.querySelector<HTMLElement>('[data-testid="composer-editor"]');
  if (!input?.isContentEditable || !input.getClientRects().length) return;

  // A normal mousedown on padding blurs the editor after the handler runs.
  event.preventDefault();
  if (input.ownerDocument.activeElement !== input) editor.focus();
}
