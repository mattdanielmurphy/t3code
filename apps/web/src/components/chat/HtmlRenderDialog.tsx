import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import { useGT } from "gt-react";
import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";

import { useViewportSize } from "~/hooks/useViewportSize";
import { observeResize } from "~/lib/observeResize";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { HtmlRenderCanvas } from "./HtmlRenderCanvas";

const CARD_PADDING = 16;

export function HtmlRenderDialog(props: {
  readonly src: string;
  readonly htmlRender: HtmlRenderReference;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly fixedCanvas?: { readonly height: number; readonly overlay?: ReactNode };
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { title } = props.htmlRender;
  const [zoom, setZoom] = useState(1);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  // A callback ref, since the popup can mount after this component's first commit.
  const measureBox = useCallback((box: HTMLDivElement) => {
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      // Rounded like clientWidth, so the two writes agree at fractional widths.
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
  }, []);
  const [contentHeight, setContentHeight] = useState<number>();
  const { fixedCanvas } = props;
  const viewport = useViewportSize();
  const cardHeight = Math.max(
    2 * CARD_PADDING + 1,
    Math.min(viewport.height * 0.86, viewport.height - 160),
  );
  const fit =
    fixedCanvas === undefined
      ? 1
      : Math.min(
          Math.max(1, width - 2 * CARD_PADDING) / HTML_RENDER_COLUMN_WIDTH,
          (cardHeight - 2 * CARD_PADDING) / fixedCanvas.height,
        );
  const scale = fit * zoom;
  const frame = (
    <HtmlRenderDocument
      src={props.src}
      title={title}
      threadRef={props.threadRef}
      className="block size-full"
      onContentHeight={fixedCanvas === undefined ? setContentHeight : undefined}
    />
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
        {/* 1144px is the widest the server measures a page; pages are written for the reply column and stretch badly beyond it. */}
        <div ref={fixedCanvas ? measureBox : undefined} className="relative w-[min(92vw,1176px)]">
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
            {fixedCanvas ? (
              <HtmlRenderCanvas
                height={fixedCanvas.height}
                scale={scale}
                overlay={fixedCanvas.overlay}
              >
                {frame}
              </HtmlRenderCanvas>
            ) : (
              <div ref={measureBox}>
                <div
                  style={{
                    zoom,
                    height: htmlRenderFrameHeight(props.htmlRender, width / zoom, contentHeight),
                  }}
                >
                  {frame}
                </div>
              </div>
            )}
          </div>
          <div className="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-white/80">
            <span className="truncate">{title}</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                aria-label={gt("Zoom out")}
                size="icon-sm"
                variant="overlay"
                disabled={zoom === 0.5}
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
                {Math.round(scale * 100)}%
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
