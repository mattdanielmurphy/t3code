import type { ReactNode } from "react";
import { HTML_RENDER_COLUMN_WIDTH } from "@t3tools/shared/htmlRender";

/** Keep the iframe's layout viewport fixed while scaling the painted canvas. */
export function HtmlRenderCanvas(props: {
  readonly height: number;
  readonly scale: number;
  readonly children: ReactNode;
  readonly overlay?: ReactNode;
}) {
  return (
    <div
      className="relative mx-auto overflow-hidden"
      style={{ width: HTML_RENDER_COLUMN_WIDTH * props.scale, height: props.height * props.scale }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          width: HTML_RENDER_COLUMN_WIDTH,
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
