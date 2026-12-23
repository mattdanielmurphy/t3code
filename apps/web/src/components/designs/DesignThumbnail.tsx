import type { EnvironmentId } from "@t3tools/contracts";
import { PaletteIcon } from "lucide-react";
import { useState } from "react";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { observeResize } from "~/lib/observeResize";

import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Skeleton } from "../ui/skeleton";

/** Wide enough that a page lays out as it does in the conversation, then scaled down to the card. */
const PAGE_WIDTH = 720;

/** A small, still view of a published page. It takes no clicks, keys or focus. */
export function DesignThumbnail(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
}) {
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const observeBox = (element: HTMLDivElement) =>
    observeResize(element, ([entry]) => {
      if (entry) setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
  const [src, setSrc] = useState<string | null>(null);
  const assetUrl = useLongLivedAssetUrl(src === null ? props.environmentId : null, {
    _tag: "attachment",
    attachmentId: props.attachmentId,
    fileName: "design.html",
    mimeType: "text/html",
    disposition: "inline",
  });
  if (src === null && assetUrl._tag === "Success") setSrc(assetUrl.url);
  const scale = box === null ? 0 : box.width / PAGE_WIDTH;
  return (
    <div ref={observeBox} aria-hidden inert className="relative min-w-0 flex-1 overflow-hidden">
      {src !== null && box !== null && scale > 0 ? (
        <div
          className="pointer-events-none absolute top-0 left-0 origin-top-left"
          style={{
            width: PAGE_WIDTH,
            height: box.height / scale,
            transform: `scale(${scale})`,
          }}
        >
          <HtmlRenderDocument
            src={src}
            title=""
            tabIndex={-1}
            containScroll
            className="block size-full"
          />
        </div>
      ) : src === null && assetUrl._tag !== "Failure" ? (
        <Skeleton className="size-full" />
      ) : src === null ? (
        <div className="flex size-full items-center justify-center bg-muted text-muted-foreground">
          <PaletteIcon className="size-6" />
        </div>
      ) : null}
    </div>
  );
}
