import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts";
import type { ThemeAppearance } from "@t3tools/shared/themePalettes";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import { useEffect, useState } from "react";

// Project icon picker swatches (500). First angle matches image pixels in sRGB,
// second is the swatch's OKLCH hue, used at controlled lightness for legibility.
const swatches = {
  red: [357, 25.331],
  orange: [29, 47.604],
  amber: [42, 70.08],
  yellow: [48, 86.047],
  lime: [78, 130.85],
  green: [151, 149.579],
  emerald: [165, 162.48],
  teal: [176, 182.503],
  cyan: [187, 215.221],
  sky: [195, 237.323],
  blue: [218, 259.815],
  indigo: [241, 277.117],
  violet: [259, 292.717],
  purple: [272, 303.9],
  fuchsia: [294, 322.15],
  pink: [328, 354.308],
  rose: [346, 16.439],
} as const satisfies Record<Exclude<ProjectIconColor, "gray">, readonly [number, number]>;

export function closestSwatch(r: number, g: number, b: number): ProjectIconColor | null {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 12) return null;
  const angle = (Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b) * 180) / Math.PI;
  let best: ProjectIconColor | null = null;
  let distance = Infinity;
  for (const name of Object.keys(swatches) as (keyof typeof swatches)[]) {
    const delta = Math.abs(((angle - swatches[name][0] + 540) % 360) - 180);
    if (delta < distance) {
      best = name;
      distance = delta;
    }
  }
  return best;
}

type Project = {
  readonly projectIcon?: ProjectIconOverride | null | undefined;
  readonly faviconPath?: string | null | undefined;
};

// The generic house glyphs share a single green tile, so use their project identities.
export function needsIconSample(project: Project | null) {
  return (
    project &&
    !project.projectIcon &&
    !/\/project-icons\/[^/]+\.svg$/i.test(project.faviconPath ?? "")
  );
}

type Sample = (src: string) => Promise<ProjectIconColor | null>;
const cache = new Map<string, ProjectIconColor | null>();

export function useProjectColor(
  project: Project | null,
  fallback: ProjectIconColor | null,
  url: string | null,
  sample: Sample,
) {
  const src = needsIconSample(project) && url && !isProjectFaviconFallbackUrl(url) ? url : null;
  const [result, setResult] = useState<{ src: string; color: ProjectIconColor | null } | null>(
    null,
  );
  useEffect(() => {
    if (!src || cache.has(src)) return;
    let current = true;
    void sample(src)
      .then((color) => {
        if (!current) return;
        if (cache.size >= 64) cache.delete(cache.keys().next().value!);
        cache.set(src, color);
        setResult({ src, color });
      })
      .catch(() => {
        /* Inaccessible icons keep the monogram color. */
      });
    return () => {
      current = false;
    };
  }, [src, sample]);
  if (!project) return null;
  const icon = project.projectIcon;
  if (icon && "color" in icon) return icon.color;
  return (src && (result?.src === src ? result.color : cache.get(src))) || fallback;
}

export function threadColors(color: ProjectIconColor, appearance: ThemeAppearance) {
  const dark = appearance === "dark";
  const tint = (lightness: number, chroma: number) =>
    color === "gray"
      ? `oklch(${lightness} 0 0)`
      : `oklch(${lightness} ${chroma} ${swatches[color][1]})`;
  return {
    canvas: dark ? tint(0.245, 0.012) : tint(0.975, 0.009),
    surfaceRaised: dark ? tint(0.315, 0.018) : tint(0.995, 0.003),
    border: dark ? tint(0.46, 0.04) : tint(0.855, 0.03),
    messageSurface: dark ? tint(0.415, 0.058) : tint(0.91, 0.045),
    messageForeground: dark ? tint(0.99, 0.005) : tint(0.225, 0.025),
    messageAction: dark ? tint(0.81, 0.105) : tint(0.46, 0.115),
    messageActionHover: dark ? tint(0.86, 0.095) : tint(0.41, 0.105),
    messageActionForeground: dark ? tint(0.17, 0) : tint(1, 0),
  };
}
