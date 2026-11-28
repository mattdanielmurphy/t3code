import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 160 90" role="img" aria-label="Slub — Unofficial">
      <text x="4" y="65" fontSize="58" fontFamily="system-ui" fill="currentColor">
        Slub
      </text>
    </svg>
  );
}
