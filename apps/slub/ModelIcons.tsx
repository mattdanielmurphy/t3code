import type { SVGProps } from "react";

/**
 * Slub's own model icons: quill, column, fox and frog for Claude; sun, earth and moon for ChatGPT.
 * One colour only (the text colour of whatever holds them): they sit on tinted hover surfaces.
 * Drawn for 16 px with a 1.5 px line. Straight lines sit on quarter-pixel centres, so their edges land
 * on whole device pixels at 2x; symmetric icons centre on 8.25 for the same reason.
 */
function Svg({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      // text-current: the composer greys bare svgs; these follow the label's colour instead.
      className={`text-current ${className ?? ""}`}
      {...props}
    />
  );
}

export function SonnetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M13.65 2.35C10 2 6.35 3.65 5.35 7.35l-.65 4 4-.65c.8-.2 1.5-.55 2.2-1L9.35 8.350l2.85-.15c1.15-1.65 1.65-3.65 1.45-5.850Z" />
      <path d="M2 14 9.35 6.65" />
    </Svg>
  );
}

export function OpusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M4 5.750a1.5 1.5 0 1 1 0-3h8.500a1.5 1.5 0 1 1 0 3" />
      <path d="M5.75 5.750v7.500M10.75 5.750v7.500M8.25 7.750v3.75" />
      <path d="M3.25 13.250h10" />
    </Svg>
  );
}

export function FableIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M3 2 6.25 4.750h3.500L13 2l.35 5 1 1.35-3.35 1.400L8 14.35 5 9.750l-3.35-1.4 1-1.350Z" />
      <path d="M5.9 8.500h.01M10.1 8.500h.01" />
    </Svg>
  );
}

export function HaikuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props} viewBox="0 0 24 24" strokeWidth="2.25">
      <path d="M5 9.2A2.8 2.8 0 1 1 10 8.2c1.3-.3 2.7-.3 4 0A2.8 2.8 0 1 1 19 9.2c1.4 1.3 2 3 2 4.8 0 3.5-4 6-9 6s-9-2.5-9-6c0-1.8.6-3.5 2-4.8Z" />
      <path d="M7.5 7.8h.01M16.5 7.8h.01" />
      <path d="M8 14.5c2.4 1.6 5.6 1.6 8 0" />
    </Svg>
  );
}

export function SolIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <circle cx="8.25" cy="8.25" r="2.5" />
      <path d="M8.25 1.250v1.500M8.25 13.750v1.500M1.25 8.250h1.500M13.75 8.250h1.5" />
      <path d="m3.65 3.65.8.8M12.05 12.050l.8.8M3.65 12.850l.8-.8M12.05 4.450l.8-.8" />
    </Svg>
  );
}

export function TerraIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props} viewBox="0 0 24 24" strokeWidth="2.25">
      <circle cx="12" cy="12" r="9" />
      <path d="M4 8.5c1.8-.3 3 .6 3.2 2.2.2 1.4 1.3 2 2.6 1.9 1.6-.1 2.4 1.3 1.8 2.8-.6 1.4-.4 3.2.6 4.6" />
      <path d="M14.5 3.300c-.6 1.6.2 3.2 1.8 3.6 1.4.4 2.1 1.6 4.4 1.4" />
    </Svg>
  );
}

export function LunaIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg {...props}>
      <path d="M10.35 2.350A5.65 5.65 0 1 0 13.65 10.65 4.65 4.65 0 0 1 10.35 2.350Z" />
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
