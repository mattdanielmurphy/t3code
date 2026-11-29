// @effect-diagnostics nodeBuiltinImport:off -- One-off asset tooling that runs outside an Effect runtime.
// Draws the Slub icon: a thread lying in an S with a slub (the thick lump in slub yarn) as its spine,
// printed with the stamp treatment shared with Mattinee and Muzak (~/projects/pages/site/muzak-icon-stamp).
//   bun scripts/icon.ts      # rewrites assets/icon.png, icon-small.png, icon.svg and overrides/slubMark.ts
// The stamp relies on SVG filters, so it is rendered once at 1024 in headless Chrome and scaled down from there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { slub } from "./paths.ts";

type Point = readonly [number, number];
const THREAD: readonly Point[] = [
  [716, 352],
  [640, 268],
  [500, 246],
  [352, 300],
  [330, 400],
  [512, 512],
  [694, 624],
  [672, 724],
  [524, 778],
  [384, 756],
  [308, 672],
];
const THIN = 54;
const FAT = 236;
const SLUB_SPAN = 0.37;

function spline(points: readonly Point[], steps = 40) {
  const at = (index: number) => points[Math.max(0, Math.min(points.length - 1, index))]!;
  const out: Point[] = [];
  for (let i = 0; i < points.length - 1; i++)
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const mix = (axis: 0 | 1) => {
        const [a, b, c, d] = [at(i - 1)[axis], at(i)[axis], at(i + 1)[axis], at(i + 2)[axis]];
        return (
          0.5 *
          (2 * b +
            (c - a) * t +
            (2 * a - 5 * b + 4 * c - d) * t * t +
            (3 * b - a - 3 * c + d) * t ** 3)
        );
      };
      out.push([mix(0), mix(1)]);
    }
  out.push(at(points.length - 1));
  return out;
}

/** Outline of the thread, widening into the slub around the middle of its length. */
function outline(step: number, digits: number) {
  const line = spline(THREAD);
  const travelled = [0];
  for (let i = 1; i < line.length; i++)
    travelled.push(
      travelled[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]),
    );
  const total = travelled.at(-1)!;
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i < line.length; i += step) {
    const before = line[Math.max(0, i - 1)]!;
    const after = line[Math.min(line.length - 1, i + 1)]!;
    const length = Math.hypot(after[0] - before[0], after[1] - before[1]);
    const [tx, ty] = [(after[0] - before[0]) / length, (after[1] - before[1]) / length];
    const fromMiddle = Math.abs(travelled[i]! / total - 0.5) / (SLUB_SPAN / 2);
    const half =
      (THIN + (FAT - THIN) * (fromMiddle >= 1 ? 0 : Math.cos((fromMiddle * Math.PI) / 2) ** 1.6)) /
      2;
    left.push(
      `${(line[i]![0] - ty * half).toFixed(digits)} ${(line[i]![1] + tx * half).toFixed(digits)}`,
    );
    right.unshift(
      `${(line[i]![0] + ty * half).toFixed(digits)} ${(line[i]![1] - tx * half).toFixed(digits)}`,
    );
  }
  return `M${left.join("L")}L${right.join("L")}Z`;
}
const ends = [THREAD[0]!, THREAD.at(-1)!];
const caps = ends.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${THIN / 2}"/>`).join("");

const { stamp, PROPOSAL, APPS } = await import(
  NodePath.resolve(NodeOS.homedir(), "projects/pages/site/muzak-icon-stamp/stamp.js")
);
const colours = { tile: "#173d37", ink: "#e9dc99", shadow: "#000000" };
APPS.slub = {
  name: "Slub Code",
  light: colours,
  dark: colours,
  mark: `<path d="${outline(2, 1)}"/>${caps}`,
};
const sized = (svg: string) =>
  svg.replace(/width="\d+" height="\d+"/, 'width="1024" height="1024"');
const big: string = sized(stamp("slub", PROPOSAL, { px: 1024 }));
const small: string = sized(stamp("slub", PROPOSAL, { px: 32 }));

const work = NodePath.resolve(slub, "tmp/icon");
NodeFS.mkdirSync(work, { recursive: true });
function render(name: string, svg: string, target: string) {
  const html = NodePath.resolve(work, `${name}.html`);
  NodeFS.writeFileSync(
    html,
    `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`,
  );
  NodeChildProcess.execFileSync(
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--default-background-color=00000000",
      `--user-data-dir=${NodePath.resolve(work, "chrome")}`,
      "--window-size=1024,1024",
      `--screenshot=${target}`,
      `file://${html}`,
    ],
    { stdio: "ignore" },
  );
}
render("big", big, NodePath.resolve(slub, "assets/icon.png"));
// Simpler master (no grain or pinholes, slightly bolder) for 64 px and below, where the texture turns to static.
render("small", small, NodePath.resolve(slub, "assets/icon-small.png"));
// In-app and browser-tab icon: the simpler master, cropped to the tile with no shadow.
NodeFS.writeFileSync(
  NodePath.resolve(slub, "assets/icon.svg"),
  small
    .replace('viewBox="0 0 1024 1024" width="1024" height="1024"', 'viewBox="100 100 824 824"')
    .replace(/<rect x="100" y="112"[^>]*\/>/, "")
    .replace(/\n\s*/g, "") + "\n",
);
NodeFS.writeFileSync(
  NodePath.resolve(slub, "overrides/slubMark.ts"),
  `// Generated by scripts/icon.ts. The Slub mark on a 1024 grid, without the stamp texture.\nexport const SLUB_MARK_PATH =\n  "${outline(5, 0)}";\nexport const SLUB_MARK_ENDS = ${JSON.stringify(ends)} as const;\nexport const SLUB_MARK_THREAD = ${THIN};\n`,
);
