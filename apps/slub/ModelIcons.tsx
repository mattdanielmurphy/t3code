import type { SVGProps } from "react";

/** Slub's own model icons: quill, column, fox and frog for Claude; stars, sun, earth and moon for ChatGPT. */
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

export function HaikuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M5 9.2A2.8 2.8 0 1 1 10 8.2c1.3-.3 2.7-.3 4 0A2.8 2.8 0 1 1 19 9.2c1.4 1.3 2 3 2 4.8 0 3.5-4 6-9 6s-9-2.5-9-6c0-1.8.6-3.5 2-4.8Z" />
      <path d="M7.5 7.8h.01M16.5 7.8h.01" />
      <path d="M8 14.5c2.4 1.6 5.6 1.6 8 0" />
    </Svg>
  );
}

const SPARK =
  "M10 3.5c.7 5.3 2.2 6.8 7.5 7.5-5.3.7-6.8 2.2-7.5 7.5-.7-5.3-2.2-6.8-7.5-7.5 5.3-.7 6.8-2.2 7.5-7.5Z";

export function AstraIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d={SPARK} fill="var(--chart-4, #9e6bbc)" stroke="none" />
      <path d={SPARK} />
      <path d="M18.5 15.5c.3 1.8 1 2.5 2.8 2.8-1.8.3-2.5 1-2.8 2.8-.3-1.8-1-2.5-2.8-2.8 1.8-.3 2.5-1 2.8-2.8Z" />
    </Svg>
  );
}

export function SolIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      <path d="m5.6 5.6 1.1 1.1M17.3 17.3l1.1 1.1M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1" />
    </Svg>
  );
}

export function TerraIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M4 8.5c1.8-.3 3 .6 3.2 2.2.2 1.4 1.3 2 2.6 1.9 1.6-.1 2.4 1.3 1.8 2.8-.6 1.4-.4 3.2.6 4.6" />
      <path d="M14.5 3.3c-.6 1.6.2 3.2 1.8 3.6 1.4.4 2.1 1.6 4.4 1.4" />
    </Svg>
  );
}

export function LunaIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M15.5 3.5A8.5 8.5 0 1 0 20.5 16 7 7 0 0 1 15.5 3.5Z" />
    </Svg>
  );
}

const FAMILIES = {
  claudeAgent: [
    [/sonnet/i, SonnetIcon],
    [/opus/i, OpusIcon],
    [/fable/i, FableIcon],
    [/haiku/i, HaikuIcon],
  ],
  codex: [
    [/\bastra\b/i, AstraIcon],
    [/\bsol\b/i, SolIcon],
    [/\bterra\b/i, TerraIcon],
    [/\bluna\b/i, LunaIcon],
  ],
} as const;

/** Slub's icon for a Claude or ChatGPT model family, or null for any other model (which keeps its provider icon). */
export function modelFamilyIcon(
  driverKind: string | null | undefined,
  model: { slug?: string | undefined; name?: string | undefined } | string | null | undefined,
) {
  if (!model || (driverKind !== "claudeAgent" && driverKind !== "codex")) return null;
  const text = typeof model === "string" ? model : `${model.slug ?? ""} ${model.name ?? ""}`;
  return FAMILIES[driverKind].find(([pattern]) => pattern.test(text))?.[1] ?? null;
}
