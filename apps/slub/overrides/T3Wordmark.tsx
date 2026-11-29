import type { SVGProps } from "react";

import { SLUB_MARK_ENDS, SLUB_MARK_PATH, SLUB_MARK_THREAD } from "./slubMark.ts";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="232 192 560 640" role="img" aria-label="Slub — Unofficial">
      <path d={SLUB_MARK_PATH} fill="currentColor" />
      {SLUB_MARK_ENDS.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={SLUB_MARK_THREAD / 2} fill="currentColor" />
      ))}
    </svg>
  );
}
