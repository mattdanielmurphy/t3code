export type ModelIconDrawing = {
  readonly viewBox: string;
  readonly strokeWidth: number;
  readonly shapes: ReadonlyArray<
    | { readonly d: string; readonly filled?: boolean }
    | { readonly cx: number; readonly cy: number; readonly r: number }
  >;
};

// Approved Slub model artwork. Keep the original view boxes and stroke widths on both clients.
export const MODEL_ICON_ART = {
  sonnet: {
    viewBox: "0 0 16 16",
    strokeWidth: 1.5,
    shapes: [
      {
        d: "M13.65 2.35C10 2 6.35 3.65 5.35 7.35l-.65 4 4-.65c.8-.2 1.5-.55 2.2-1L9.35 8.350l2.85-.15c1.15-1.65 1.65-3.65 1.45-5.850Z",
      },
      { d: "M2 14 9.35 6.65" },
    ],
  },
  opus: {
    viewBox: "0 0 16 16",
    strokeWidth: 1.5,
    shapes: [
      { d: "M4 5.750a1.5 1.5 0 1 1 0-3h8.500a1.5 1.5 0 1 1 0 3" },
      { d: "M5.75 5.750v7.500M10.75 5.750v7.500M8.25 7.750v3.75" },
      { d: "M3.25 13.250h10" },
    ],
  },
  fable: {
    viewBox: "0 0 16 16",
    strokeWidth: 1.5,
    shapes: [
      {
        d: "M3 2 6.25 4.750h3.500L13 2l.35 5 1 1.35-3.35 1.400L8 14.35 5 9.750l-3.35-1.4 1-1.350Z",
      },
      { d: "M5.9 8.500h.01M10.1 8.500h.01" },
    ],
  },
  haiku: {
    viewBox: "0 0 24 24",
    strokeWidth: 2,
    shapes: [
      { d: "M10.8 8.2 2.4 5.4C2.5 7.9 5.2 11.1 10.5 9Z" },
      { d: "M13.2 8.2 21.6 5.4C21.5 7.9 18.8 11.1 13.5 9Z" },
      { d: "M10.9 12.1 3.8 16.6C5.9 18.3 9.9 18.4 11.4 12.9Z" },
      { d: "M13.1 12.1 20.2 16.6C18.1 18.3 14.1 18.4 12.6 12.9Z" },
      { d: "M12 7v14.6" },
      { d: "M10.8 4.4h.01M13.2 4.4h.01" },
    ],
  },
  astra: {
    viewBox: "0 0 24 24",
    strokeWidth: 2,
    shapes: [
      { d: "M7.5 13a4.5 4.5 0 0 1 9 0" },
      { d: "M12 8.5V6.7" },
      { d: "M12 5.1h.01" },
      { d: "M2 16 7 13h10l5 3-5 3H7Z" },
      { d: "M7.8 16h.01M12 16h.01M16.2 16h.01" },
    ],
  },
  sol: {
    viewBox: "0 0 24 24",
    strokeWidth: 2,
    shapes: [
      {
        d: "M12 2.4 14.6 5.7 20.3 3.2 19.5 8.6 22.7 11.1 19.7 14.4 21.4 18.4 17 19 16 22.8 12 21 8 22.8 7 19 2.6 18.4 4.3 14.4 1.3 11.1 4.5 8.6 3.7 3.2 9.4 5.7Z",
      },
      { d: "M7.2 11.2A2.2 2.2 0 0 1 10.2 8h3.6a2.2 2.2 0 0 1 3 3.2l.6 3.2-3 4.2H9.6l-3-4.2Z" },
      { d: "M10.1 12h.01M13.9 12h.01" },
      { d: "M10.5 14.4h3L12 16Z", filled: true },
      { d: "M12 16v2.6" },
    ],
  },
  terra: {
    viewBox: "0 0 24 24",
    strokeWidth: 2,
    shapes: [
      { d: "M9 6.4h6l3.6 3.4v5.8L15 19H9l-3.6-3.4V9.8Z" },
      { d: "M12 10.4 14.6 11.7v2.4L12 15.4 9.4 14.1v-2.4Z" },
      { d: "M10 6.4 10.2 3.6 12 2.2l1.8 1.4.2 2.8" },
      { d: "M5.4 9.8 3.2 7.6M18.6 9.8l2.2-2.2M5.4 15.6l-2 2M18.6 15.6l2 2M12 19v2.4" },
    ],
  },
  luna: {
    viewBox: "0 0 24 24",
    strokeWidth: 2,
    shapes: [
      { d: "M8.8 20 6.4 16.2 5 10l-.2-6.6L8.6 6 12 7.2 15.4 6l3.8-2.6L19 10l-1.4 6.2-2.4 3.8" },
      { cx: 9.2, cy: 11.2, r: 2.1 },
      { cx: 14.8, cy: 11.2, r: 2.1 },
      { d: "M11 14.2h2l-1 1.8Z", filled: true },
      { d: "M5 20h14" },
    ],
  },
} as const satisfies Record<string, ModelIconDrawing>;

export type SlubModelFamily = keyof typeof MODEL_ICON_ART;

const FAMILIES = {
  claudeAgent: [
    [/sonnet/i, "sonnet"],
    [/opus/i, "opus"],
    [/fable/i, "fable"],
    [/haiku/i, "haiku"],
  ],
  codex: [
    [/\bastra\b/i, "astra"],
    [/\bsol\b/i, "sol"],
    [/\bterra\b/i, "terra"],
    [/\bluna\b/i, "luna"],
  ],
} as const;

export function slubModelFamily(
  driverKind: string | null | undefined,
  model: { slug?: string | undefined; name?: string | undefined } | string | null | undefined,
) {
  if (!model || (driverKind !== "claudeAgent" && driverKind !== "codex")) return null;
  const text = typeof model === "string" ? model : `${model.slug ?? ""} ${model.name ?? ""}`;
  return FAMILIES[driverKind].find(([pattern]) => pattern.test(text))?.[1] ?? null;
}
