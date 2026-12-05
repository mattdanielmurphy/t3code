import type { SVGProps } from "react";

/** Slub's own icons for Claude's three model families (quill, Ionic column, fox), drawn by the designer. */
function Svg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

export function SonnetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M20.5 3.5C15 3 9.5 5.5 8 11l-1 6 6-1c1.2-.3 2.3-.8 3.3-1.5L14 12.5l4.3-.2c1.7-2.5 2.5-5.5 2.2-8.8Z" />
      <path d="M3 21 14 10" />
    </Svg>
  );
}

export function OpusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M6 8.5a2.25 2.25 0 1 1 0-4.5h12a2.25 2.25 0 1 1 0 4.5" />
      <path d="M8 8.5v12" />
      <path d="M16 8.5v12" />
      <path d="M12 11.5v6" />
      <path d="M4.5 20.5h15" />
    </Svg>
  );
}

export function FableIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path
        d="M4.5 3 9.5 7h5l5-4 .3 5L12 10.5 4.2 8Z"
        fill="var(--chart-5, #a32384)"
        stroke="none"
      />
      <path d="M4.5 3 9.5 7h5l5-4 .5 7.5 1.5 2-5 2-4.5 7-4.5-7-5-2 1.5-2Z" />
      <path d="M8.8 12.8h.01" />
      <path d="M15.2 12.8h.01" />
      <path d="M10.4 19h3.2L12 21.5Z" fill="currentColor" />
    </Svg>
  );
}

/** The family icon for a Claude model, or null for any other model (which keeps its provider icon). */
export function claudeFamilyIcon(
  driverKind: string | null | undefined,
  model: { slug?: string | undefined; name?: string | undefined } | string | null | undefined,
) {
  if (driverKind !== "claudeAgent" || !model) return null;
  const text = typeof model === "string" ? model : `${model.slug ?? ""} ${model.name ?? ""}`;
  if (/sonnet/i.test(text)) return SonnetIcon;
  if (/opus/i.test(text)) return OpusIcon;
  if (/fable/i.test(text)) return FableIcon;
  return null;
}
