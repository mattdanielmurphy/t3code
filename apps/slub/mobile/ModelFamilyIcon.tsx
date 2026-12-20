import { Circle, Path, Svg } from "react-native-svg";
import { useResolveClassNames } from "uniwind";
import { MODEL_ICON_ART, slubModelFamily, type ModelIconDrawing } from "./modelIconArt";

export function ModelFamilyIcon(props: {
  readonly driverKind: string;
  readonly slug: string;
  readonly name: string;
}) {
  const family = slubModelFamily(props.driverKind, props);
  const { color } = useResolveClassNames("text-foreground");
  if (!family) return null;
  const drawing: ModelIconDrawing = MODEL_ICON_ART[family];
  return (
    <Svg
      accessible={false}
      width={18}
      height={18}
      viewBox={drawing.viewBox}
      fill="none"
      stroke={color}
      strokeWidth={drawing.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawing.shapes.map((shape) =>
        "d" in shape ? (
          <Path key={shape.d} d={shape.d} fill={shape.filled ? color : undefined} />
        ) : (
          <Circle key={shape.cx} cx={shape.cx} cy={shape.cy} r={shape.r} />
        ),
      )}
    </Svg>
  );
}
