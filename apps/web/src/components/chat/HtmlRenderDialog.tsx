import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useViewportSize } from "~/hooks/useViewportSize";
import { observeResize } from "~/lib/observeResize";

import { HtmlRenderCanvas, isProportionalArtwork } from "./HtmlRenderCanvas";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";

const CARD_PADDING = 16;

export function HtmlRenderDialog(props: {
  readonly src: string;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { title } = props.htmlRender;
  const [zoom, setZoom] = useState(1);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  // A callback ref, since the popup can mount after this component's first commit.
  const measureBox = (box: HTMLDivElement) => {
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  };
  const [contentHeight, setContentHeight] = useState<number>();
  const layoutWidth = isProportionalArtwork(props.htmlRender)
    ? Math.min(width, HTML_RENDER_COLUMN_WIDTH)
    : width;
  const viewport = useViewportSize();
  const cardHeight = Math.max(
    2 * CARD_PADDING + 1,
    Math.min(viewport.height * 0.86, viewport.height - 160),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1"
        initialFocus={closeButtonRef}
      >
        <DialogTitle className="sr-only">{gt("Expanded {title} preview", { title })}</DialogTitle>
        <div className="relative w-[min(92vw,1176px)]">
          <Button
            ref={closeButtonRef}
            aria-label={gt("Close")}
            size="icon-xs"
            variant="media-close"
            className="absolute right-0 -top-10 z-20"
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
          <div
            className="overflow-auto overscroll-contain rounded-lg bg-background shadow-2xl ring-1 ring-border/70"
            style={{ maxHeight: cardHeight, padding: CARD_PADDING }}
          >
            <div ref={measureBox}>
              <HtmlRenderCanvas
                width={layoutWidth}
                scale={zoom}
                height={htmlRenderFrameHeight(props.htmlRender, layoutWidth, contentHeight)}
              >
                <HtmlRenderDocument
                  src={props.src}
                  title={title}
                  threadRef={props.threadRef}
                  className="block size-full"
                  onContentHeight={setContentHeight}
                />
              </HtmlRenderCanvas>
            </div>
          </div>
          <div className="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-white/80">
            <span className="truncate">{title}</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                aria-label={gt("Zoom out")}
                size="icon-sm"
                variant="overlay"
                disabled={zoom === 0.25}
                onClick={() => setZoom((value) => value - 0.25)}
              >
                <MinusIcon />
              </Button>
              <Button
                aria-label={gt("Reset zoom")}
                size="sm"
                variant="overlay"
                onClick={() => setZoom(1)}
              >
                {Math.round(zoom * 100)}%
              </Button>
              <Button
                aria-label={gt("Zoom in")}
                size="icon-sm"
                variant="overlay"
                disabled={zoom === 2}
                onClick={() => setZoom((value) => value + 0.25)}
              >
                <PlusIcon />
              </Button>
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
