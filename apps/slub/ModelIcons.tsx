import type { SVGProps } from "react";
import {
  MODEL_ICON_ART,
  slubModelFamily,
  type ModelIconDrawing,
  type SlubModelFamily,
} from "./modelIconArt";

function createModelIcon(family: SlubModelFamily) {
  const drawing: ModelIconDrawing = MODEL_ICON_ART[family];
  return function ModelFamilyIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={drawing.viewBox}
        fill="none"
        stroke="currentColor"
        strokeWidth={drawing.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-slub-model-family={family}
        // The composer greys bare SVGs. These follow the label color.
        className={`text-current ${className ?? ""}`}
        {...props}
      >
        {drawing.shapes.map((shape) =>
          "d" in shape ? (
            <path key={shape.d} d={shape.d} fill={shape.filled ? "currentColor" : undefined} />
          ) : (
            <circle key={shape.cx} cx={shape.cx} cy={shape.cy} r={shape.r} />
          ),
        )}
      </svg>
    );
  };
}

export const SonnetIcon = createModelIcon("sonnet");
export const OpusIcon = createModelIcon("opus");
export const FableIcon = createModelIcon("fable");
export const HaikuIcon = createModelIcon("haiku");
export const AstraIcon = createModelIcon("astra");
export const SolIcon = createModelIcon("sol");
export const TerraIcon = createModelIcon("terra");
export const LunaIcon = createModelIcon("luna");

const ICONS = {
  sonnet: SonnetIcon,
  opus: OpusIcon,
  fable: FableIcon,
  haiku: HaikuIcon,
  astra: AstraIcon,
  sol: SolIcon,
  terra: TerraIcon,
  luna: LunaIcon,
};

export function modelFamilyIcon(...args: Parameters<typeof slubModelFamily>) {
  const family = slubModelFamily(...args);
  return family === null ? null : ICONS[family];
}
