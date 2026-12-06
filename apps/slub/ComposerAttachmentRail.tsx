import { useLayoutEffect, useRef, type ReactNode } from "react";

// Wide windows: the rail sits beside the composer and matches the whole composer box, top edge to
// bottom edge, at any editor height. Its CSS containing block is the editor body, which ends above
// the footer, so the box is measured and the rail's top and height follow it. Previews wrap into
// as many columns as the space beside the composer allows, then scroll.
const RAIL_GAP_PX = 8;
const RAIL_EDGE_PX = 16;
const RAIL_MAX_PX = 288;

export function ComposerAttachmentRail(props: {
  readonly queued: ReactNode;
  readonly media: ReactNode;
  readonly files: ReactNode;
}) {
  const hasContent = props.queued !== null || props.media !== null || props.files !== null;
  return hasContent ? (
    <RailBox>
      {props.queued}
      {props.media}
      {props.files}
    </RailBox>
  ) : null;
}

function RailBox(props: { readonly children: ReactNode }) {
  const railRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const rail = railRef.current;
    const surface = rail?.closest<HTMLElement>('[data-chat-composer-surface="true"]');
    const body = rail?.closest<HTMLElement>('[data-chat-composer-body="true"]');
    if (!rail || !surface || !body) return;
    const sync = () => {
      if (getComputedStyle(rail).position !== "absolute") {
        rail.style.removeProperty("top");
        rail.style.removeProperty("height");
        rail.style.removeProperty("max-width");
        rail.style.removeProperty("width");
        rail.style.removeProperty("visibility");
        return;
      }
      const box = surface.getBoundingClientRect();
      const origin = body.getBoundingClientRect();
      rail.style.top = `${box.top - origin.top}px`;
      rail.style.height = `${box.height}px`;
      // Room to the right: up to the edge of the first ancestor wider than the composer.
      let column: HTMLElement | null = surface.parentElement;
      while (column && column.getBoundingClientRect().right <= box.right + 1) {
        column = column.parentElement;
      }
      const edge = column ? column.getBoundingClientRect().right : window.innerWidth;
      const room = Math.min(edge, window.innerWidth) - box.right - RAIL_GAP_PX - RAIL_EDGE_PX;
      rail.style.maxWidth = `${Math.max(0, Math.min(RAIL_MAX_PX, room))}px`;
      // Wrapped previews leave a gap at the right of a max-content box; shrink to the last column.
      rail.style.removeProperty("width");
      const railBox = rail.getBoundingClientRect();
      let contentRight = railBox.left;
      let visibleItems = 0;
      for (const row of Array.from(rail.children)) {
        for (const item of Array.from(row.children)) {
          const itemBox = item.getBoundingClientRect();
          if (itemBox.width === 0 || getComputedStyle(item).visibility === "hidden") continue;
          visibleItems += 1;
          contentRight = Math.max(contentRight, itemBox.right);
        }
      }
      // Right after sending, rows can linger with only hidden or empty tiles: show no empty box.
      rail.style.visibility = visibleItems === 0 ? "hidden" : "";
      const style = getComputedStyle(rail);
      const trailing = parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
      if (contentRight > railBox.left) {
        rail.style.width = `${Math.ceil(contentRight - railBox.left + trailing)}px`;
      }
    };
    const observer = new ResizeObserver(sync);
    observer.observe(surface);
    observer.observe(body);
    const observeRows = () => {
      for (const row of Array.from(rail.children)) observer.observe(row);
    };
    observeRows();
    // A queued, media or file row can appear while the rail is open.
    const rows = new MutationObserver(() => {
      observeRows();
      sync();
    });
    rows.observe(rail, { childList: true });
    sync();
    return () => {
      observer.disconnect();
      rows.disconnect();
    };
  }, []);

  return (
    <div
      ref={railRef}
      data-slub-composer-attachments="true"
      className="mb-2 max-h-24 min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-card p-2 [&>*:last-child]:mb-0 @min-[62rem]/slub-composer-lane:absolute @min-[62rem]/slub-composer-lane:start-full @min-[62rem]/slub-composer-lane:top-0 @min-[62rem]/slub-composer-lane:ms-2 @min-[62rem]/slub-composer-lane:mb-0 @min-[62rem]/slub-composer-lane:max-h-none @min-[62rem]/slub-composer-lane:w-max @min-[62rem]/slub-composer-lane:shadow-xs"
    >
      {props.children}
    </div>
  );
}
