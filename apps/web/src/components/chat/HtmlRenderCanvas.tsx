import type { ReactNode } from "react";
import { HTML_RENDER_COLUMN_WIDTH, type HtmlRenderReference } from "@t3tools/shared/htmlRender";

// A single responsive graphic grows in proportion to its width, sometimes
// with a small fixed margin. Keep ordinary reflowing pages in the wide lane.
export function isProportionalArtwork({ heights }: HtmlRenderReference) {
  if (!heights || heights.length < 3) return false;
  const [firstWidth, firstHeight] = heights[0]!;
  const [lastWidth, lastHeight] = heights[heights.length - 1]!;
  if (lastWidth <= firstWidth || lastHeight <= firstHeight) return false;
  const slope = (lastHeight - firstHeight) / (lastWidth - firstWidth);
  const offset = firstHeight - slope * firstWidth;
  return (
    Math.abs(offset) <= 16 && heights.every(([w, h]) => Math.abs(h - (slope * w + offset)) <= 1)
  );
}

/** Keep the iframe's layout viewport fixed while scaling the painted canvas. */
export function HtmlRenderCanvas(props: {
  readonly width?: number;
  readonly height: number;
  readonly scale: number;
  readonly children: ReactNode;
  readonly overlay?: ReactNode;
}) {
  const width = props.width ?? HTML_RENDER_COLUMN_WIDTH;
  return (
    <div
      className="relative mx-auto overflow-hidden"
      style={{ width: width * props.scale, height: props.height * props.scale }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width,
          height: props.height,
          transform: `scale(${props.scale})`,
        }}
      >
        {props.children}
      </div>
      {props.overlay}
    </div>
  );
}
