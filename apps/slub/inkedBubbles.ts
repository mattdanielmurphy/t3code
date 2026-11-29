import { useEffect } from "react";

/*
 * Your message bubbles in the Slub theme: Mattinee's pale green bean with a hand-inked outline.
 * Shapes copied from hud-kit web/shelves/shape.js (blob, inked), so they match Mattinee and Muzak.
 */

type Point = [number, number];

function rng(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), h | 1);
    h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
    return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
  };
}

function smooth(points: Point[]) {
  const n = points.length;
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(points[0]![0])} ${f(points[0]![1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i + n - 1) % n]!;
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const c = points[(i + 2) % n]!;
    d += `C${f(a[0] + (b[0] - p0[0]) / 6)} ${f(a[1] + (b[1] - p0[1]) / 6)} ${f(b[0] - (c[0] - a[0]) / 6)} ${f(b[1] - (c[1] - a[1]) / 6)} ${f(b[0])} ${f(b[1])}`;
  }
  return `${d}Z`;
}

/** A lopsided rounded rectangle (corner radius `radius`) for a w×h box, wobbling by up to `amp` px. */
function blobPoints(w: number, h: number, seed: string, radius: number, amp: number): Point[] {
  const r = rng(seed);
  const a = w / 2;
  const b = h / 2;
  const q = Math.min(radius, Math.min(a, b) - 1);
  const outline: Point[] = [];
  for (let corner = 0; corner < 4; corner++) {
    const cx = (corner === 0 || corner === 3 ? 1 : -1) * (a - q);
    const cy = (corner < 2 ? 1 : -1) * (b - q);
    for (let i = 0; i < 225; i++) {
      const th = (corner * Math.PI) / 2 + (i / 224) * (Math.PI / 2);
      outline.push([cx + q * Math.cos(th), cy + q * Math.sin(th)]);
    }
  }
  const m = outline.length;
  const lengths = [0];
  for (let i = 1; i <= m; i++) {
    const p = outline[i % m]!;
    const o = outline[i - 1]!;
    lengths[i] = lengths[i - 1]! + Math.hypot(p[0] - o[0], p[1] - o[1]);
  }
  const perimeter = lengths[m]!;
  const n = Math.max(26, Math.round((2 * (w + h) * 0.9) / Math.min(55, Math.min(w, h) / 3.5)));
  const even: Point[] = [];
  for (let i = 0, j = 0; i < n; i++) {
    const t = (i / n) * perimeter;
    while (lengths[j + 1]! < t) j++;
    const e = outline[j]!;
    const f = outline[(j + 1) % m]!;
    const g = (t - lengths[j]!) / (lengths[j + 1]! - lengths[j]! || 1);
    even.push([e[0] + (f[0] - e[0]) * g, e[1] + (f[1] - e[1]) * g]);
  }
  const p1 = r() * 6.3;
  const p2 = r() * 6.3;
  const p3 = r() * 6.3;
  return even.map((p, i) => {
    const u = (i / n) * 2 * Math.PI;
    const prev = even[(i + n - 1) % n]!;
    const next = even[(i + 1) % n]!;
    const tx = next[0] - prev[0];
    const ty = next[1] - prev[1];
    const l = Math.hypot(tx, ty) || 1;
    const k =
      amp * (Math.sin(u + p1) * 0.55 + Math.sin(2 * u + p2) * 0.4 + Math.sin(3 * u + p3) * 0.1);
    return [a + p[0] + (ty / l) * k, b + p[1] - (tx / l) * k];
  });
}

/** The outline pushed out along its normal by a thickness that swells slowly between lo and hi px. */
function inkedRing(points: Point[], seed: string, lo: number, hi: number) {
  const r = rng(seed);
  const phase = r() * 6.3;
  const n = points.length;
  const outer = points.map((p, j): Point => {
    const a = points[(j + n - 1) % n]!;
    const b = points[(j + 1) % n]!;
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    const u = (j / n) * 2 * Math.PI;
    // One slow swell around the bubble and no quick wiggle, so the line stays smooth and even.
    const k = lo + (hi - lo) * (0.5 + 0.5 * Math.sin(2 * u + phase));
    return [p[0] + (ty / l) * k, p[1] - (tx / l) * k];
  });
  return smooth(outer) + smooth(points);
}

export const INK = { lo: 2.7, hi: 3.4, wobble: 1.4, radius: 15 };

/** The bubble's fill and its ink ring (even-odd), as SVG path data for a w×h box. */
export function inkedBubblePaths(w: number, h: number, seed: string) {
  const points = blobPoints(w, h, seed, INK.radius, INK.wobble);
  return { fill: smooth(points), ink: inkedRing(points, `${seed}i`, INK.lo, INK.hi) };
}

const STYLE = `
html[data-theme-id="slub"] [data-user-message-bubble].bg-message {
  --slub-bean: #cfe9cc; --slub-bean-ink: #2a3528; --slub-bean-line: #3b4a05;
  position: relative; background: transparent; color: var(--slub-bean-ink); isolation: isolate;
}
html.dark[data-theme-id="slub"] [data-user-message-bubble].bg-message {
  --slub-bean: #445542; --slub-bean-ink: #fff; --slub-bean-line: #adcd4a;
}
.slub-bean { display: none; }
html[data-theme-id="slub"] [data-user-message-bubble].bg-message > .slub-bean {
  display: block; position: absolute; inset: 0; z-index: -1; overflow: visible; pointer-events: none;
}
.slub-bean .fill { fill: var(--slub-bean); }
.slub-bean .ink { fill: var(--slub-bean-line); fill-rule: evenodd; }
`;

const SVG = "http://www.w3.org/2000/svg";
const BUBBLE = "[data-user-message-bubble].bg-message";

function draw(bubble: HTMLElement) {
  const w = bubble.offsetWidth;
  const h = bubble.offsetHeight;
  let svg = bubble.querySelector<SVGSVGElement>(":scope > svg.slub-bean");
  if (svg && svg.dataset.size === `${w}x${h}`) return;
  if (w < 8 || h < 8) return;
  if (!svg) {
    svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", "slub-bean");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = '<path class="fill"/><path class="ink"/>';
    bubble.append(svg);
  }
  const seed =
    bubble.closest("[data-timeline-row-id]")?.getAttribute("data-timeline-row-id") ??
    (bubble.textContent ?? "").slice(0, 80);
  const { fill, ink } = inkedBubblePaths(w, h, seed);
  svg.dataset.size = `${w}x${h}`;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.firstElementChild!.setAttribute("d", fill);
  svg.lastElementChild!.setAttribute("d", ink);
}

/** Draws each user bubble's hand-cut shape once it appears, and again only when its size changes. */
export function useInkedBubbles() {
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.append(style);
    const seen = new WeakSet<Element>();
    const sizes = new ResizeObserver((entries) => {
      for (const entry of entries) draw(entry.target as HTMLElement);
    });
    const watch = (bubble: HTMLElement) => {
      if (seen.has(bubble)) return;
      seen.add(bubble);
      sizes.observe(bubble);
    };
    const scan = (root: Element | Document) => {
      if (root instanceof HTMLElement && root.matches(BUBBLE)) watch(root);
      for (const bubble of root.querySelectorAll<HTMLElement>(BUBBLE)) watch(bubble);
    };
    const added = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes) if (node instanceof Element) scan(node);
    });
    scan(document);
    added.observe(document.body, { childList: true, subtree: true });
    return () => {
      added.disconnect();
      sizes.disconnect();
      style.remove();
    };
  }, []);
}
