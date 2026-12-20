import { useLayoutEffect, useRef, type ReactNode } from "react";

// The side rail is positioned from the editor body and aligned to the composer box. Screenshot
// blocks can extend above the composer while the regular previews wrap within its height.
const RAIL_GAP_PX = 8;
const RAIL_EDGE_PX = 16;
const RAIL_MIN_PX = 100; // One thumbnail, padding, and a vertical scrollbar.
const RAIL_MAX_PX = 288;
const SCREENSHOT_RAIL_MIN_PX = 240; // One full screenshot card, padding, and a vertical scrollbar.
const SCREENSHOT_STACK_MAX_HEIGHT_PX = 352; // Shows up to ~2 screenshot blocks; longer stacks scroll.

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
    const lane = surface.closest<HTMLElement>(".chat-composer-lane");
    const sync = () => {
      const box = surface.getBoundingClientRect();
      const rtl = getComputedStyle(surface).direction === "rtl";
      const laneBox = lane?.getBoundingClientRect();
      const laneStyle = lane ? getComputedStyle(lane) : null;
      const edgeInset = laneStyle ? parseFloat(laneStyle.paddingInlineEnd) : 0;
      const room =
        (rtl
          ? box.left - Math.max((laneBox?.left ?? box.left) + edgeInset, 0)
          : Math.min((laneBox?.right ?? box.right) - edgeInset, window.innerWidth) - box.right) -
        RAIL_GAP_PX -
        RAIL_EDGE_PX;
      const hasScreenshotBlocks = rail.querySelector('[data-screenshot-block="true"]') !== null;
      const fitsBesideComposer =
        room >= (hasScreenshotBlocks ? SCREENSHOT_RAIL_MIN_PX : RAIL_MIN_PX);
      rail.toggleAttribute("data-side", fitsBesideComposer);
      rail.style.removeProperty("visibility");
      if (!fitsBesideComposer) {
        rail.style.removeProperty("top");
        rail.style.removeProperty("max-height");
        rail.style.removeProperty("max-width");
        rail.style.removeProperty("width");
        return;
      }
      const origin = body.getBoundingClientRect();
      rail.style.maxWidth = `${Math.min(RAIL_MAX_PX, room)}px`;
      // Wrapped previews can leave a gap after the last column in a max-content box.
      rail.style.removeProperty("width");
      rail.style.removeProperty("max-height");
      if (hasScreenshotBlocks) {
        const scrollTop = rail.scrollTop;
        const naturalHeight = rail.scrollHeight + rail.offsetHeight - rail.clientHeight;
        const maxHeight = Math.max(
          box.height,
          Math.min(
            SCREENSHOT_STACK_MAX_HEIGHT_PX,
            Math.floor(window.innerHeight * 0.45),
            box.bottom - RAIL_EDGE_PX,
          ),
        );
        const extension = Math.max(0, Math.min(naturalHeight, maxHeight) - box.height);
        rail.style.top = `${box.top - extension - origin.top}px`;
        rail.style.maxHeight = `${maxHeight}px`;
        rail.scrollTop = scrollTop;
      } else {
        rail.style.top = `${box.top - origin.top}px`;
        rail.style.maxHeight = `${box.height}px`;
      }
      const railBox = rail.getBoundingClientRect();
      let contentWidth = 0;
      let visibleItems = 0;
      for (const row of Array.from(rail.children)) {
        for (const item of Array.from(row.children)) {
          const itemBox = item.getBoundingClientRect();
          if (itemBox.width === 0 || getComputedStyle(item).visibility === "hidden") continue;
          visibleItems += 1;
          const itemEnd = rtl ? railBox.right - itemBox.left : itemBox.right - railBox.left;
          contentWidth = Math.max(contentWidth, itemEnd);
        }
      }
      // Right after sending, rows can linger with only hidden or empty tiles: show no empty box.
      rail.style.visibility = visibleItems === 0 ? "hidden" : "";
      const style = getComputedStyle(rail);
      const trailing = parseFloat(style.paddingInlineEnd) + parseFloat(style.borderInlineEndWidth);
      if (contentWidth > 0) {
        rail.style.width = `${Math.ceil(contentWidth + trailing)}px`;
      }
    };
    const observer = new ResizeObserver(sync);
    observer.observe(surface);
    observer.observe(body);
    if (lane) observer.observe(lane);
    const observeRows = () => {
      for (const row of Array.from(rail.children)) observer.observe(row);
    };
    observeRows();
    // A queued, media or file row can appear while the rail is open.
    const rows = new MutationObserver(() => {
      observeRows();
      sync();
    });
    rows.observe(rail, { childList: true, subtree: true });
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
      className="mb-2 max-h-24 min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-border/60 bg-card p-2 has-[[data-screenshot-block=true]]:max-h-[min(22rem,42dvh)] [&>*:last-child]:mb-0 data-side:absolute data-side:start-full data-side:top-0 data-side:ms-2 data-side:mb-0 data-side:max-h-none data-side:w-max data-side:shadow-xs"
    >
      {props.children}
    </div>
  );
}
