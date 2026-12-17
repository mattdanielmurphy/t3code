import type { SVGProps } from "react";

/**
 * Slub's own model icons: quill, column, fox and dragonfly for Claude; flying saucer, lion, turtle and owl for ChatGPT.
 * One colour only (the text colour of whatever holds them): they sit on tinted hover surfaces.
 * The Claude three are drawn for 16 px with a 1.5 px line. Straight lines sit on quarter-pixel centres, so their edges land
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

/** The designer's round-3 drawings keep their own 24 box and 2-unit line (tauri-monorepo studio/designer/slub-code-model-icons). */
function Svg24(props: SVGProps<SVGSVGElement>) {
  return <Svg {...props} viewBox="0 0 24 24" strokeWidth="2" />;
}

export function HaikuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg24 {...props}>
      <path d="M10.8 8.2 2.4 5.4C2.5 7.9 5.2 11.1 10.5 9Z" />
      <path d="M13.2 8.2 21.6 5.4C21.5 7.9 18.8 11.1 13.5 9Z" />
      <path d="M10.9 12.1 3.8 16.6C5.9 18.3 9.9 18.4 11.4 12.9Z" />
      <path d="M13.1 12.1 20.2 16.6C18.1 18.3 14.1 18.4 12.6 12.9Z" />
      <path d="M12 7v14.6" />
      <path d="M10.8 4.4h.01M13.2 4.4h.01" />
    </Svg24>
  );
}

export function AstraIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg24 {...props}>
      <path d="M7.5 13a4.5 4.5 0 0 1 9 0" />
      <path d="M12 8.5V6.7" />
      <path d="M12 5.1h.01" />
      <path d="M2 16 7 13h10l5 3-5 3H7Z" />
      <path d="M7.8 16h.01M12 16h.01M16.2 16h.01" />
    </Svg24>
  );
}

export function SolIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg24 {...props}>
      <path d="M12 2.4 14.6 5.7 20.3 3.2 19.5 8.6 22.7 11.1 19.7 14.4 21.4 18.4 17 19 16 22.8 12 21 8 22.8 7 19 2.6 18.4 4.3 14.4 1.3 11.1 4.5 8.6 3.7 3.2 9.4 5.7Z" />
      <path d="M7.2 11.2A2.2 2.2 0 0 1 10.2 8h3.6a2.2 2.2 0 0 1 3 3.2l.6 3.2-3 4.2H9.6l-3-4.2Z" />
      <path d="M10.1 12h.01M13.9 12h.01" />
      <path d="M10.5 14.4h3L12 16Z" fill="currentColor" />
      <path d="M12 16v2.6" />
    </Svg24>
  );
}

export function TerraIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg24 {...props}>
      <path d="M9 6.4h6l3.6 3.4v5.8L15 19H9l-3.6-3.4V9.8Z" />
      <path d="M12 10.4 14.6 11.7v2.4L12 15.4 9.4 14.1v-2.4Z" />
      <path d="M10 6.4 10.2 3.6 12 2.2l1.8 1.4.2 2.8" />
      <path d="M5.4 9.8 3.2 7.6M18.6 9.8l2.2-2.2M5.4 15.6l-2 2M18.6 15.6l2 2M12 19v2.4" />
    </Svg24>
  );
}

export function LunaIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <Svg24 {...props}>
      <path d="M8.8 20 6.4 16.2 5 10l-.2-6.6L8.6 6 12 7.2 15.4 6l3.8-2.6L19 10l-1.4 6.2-2.4 3.8" />
      <circle cx="9.2" cy="11.2" r="2.1" />
      <circle cx="14.8" cy="11.2" r="2.1" />
      <path d="M11 14.2h2l-1 1.8Z" fill="currentColor" />
      <path d="M5 20h14" />
    </Svg24>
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
