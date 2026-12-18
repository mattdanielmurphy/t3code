// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";

import type { Plugin } from "vite-plus";
import manifest from "../overrides.json" with { type: "json" };
import { repo, slub } from "./paths.ts";
import { transformBranding } from "./branding.ts";

export type Override = {
  upstream: string;
  blob: string;
  reason: string;
  /** Upstream changes to a loud file must be audited by hand before an upgrade is accepted. */
  loud?: boolean;
  replacement?: string;
  edits?: { before: string; after: string }[];
};

export function applyEdits(source: string, entry: Override) {
  for (const edit of entry.edits ?? []) {
    if (source.split(edit.before).length !== 2)
      throw new Error(`Slub override needs review: ${entry.upstream} (${entry.reason})`);
    // A function keeps `$&` and similar patterns in the replacement literal.
    source = source.replace(edit.before, () => edit.after);
  }
  return source;
}

export function indexOverrides(entries: readonly Override[]) {
  const byUpstream = new Map<string, Override>();
  for (const entry of entries) {
    const path = NodePath.resolve(repo, entry.upstream);
    if (byUpstream.has(path)) {
      throw new Error(`Duplicate Slub override for ${entry.upstream}`);
    }
    byUpstream.set(path, entry);
  }
  return byUpstream;
}

export function slubOverlay(): Plugin {
  const entries = indexOverrides(manifest.overrides);
  const replacements = new Map(
    [...entries.values()]
      .filter((entry) => entry.replacement)
      .map((entry) => [
        NodePath.resolve(repo, entry.upstream),
        NodePath.resolve(slub, entry.replacement!),
      ]),
  );
  return {
    name: "slub:upstream-overlay",
    enforce: "pre",
    outputOptions(options) {
      return { ...options, sourcemapExcludeSources: true };
    },
    transform(source, id) {
      const code = transformBranding(source, id);
      if (code !== undefined && code !== source) return { code, map: null };
    },
    async resolveId(source, importer) {
      if (!importer) return;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (!resolved) return;
      const [path, query] = resolved.id.split("?");
      const replacement = path && replacements.get(path);
      if (replacement) return replacement + (query ? `?${query}` : "");
    },
    load(id) {
      const entry = entries.get(id.split("?")[0] ?? id);
      if (!entry?.edits) return;
      return {
        code: applyEdits(
          NodeFS.readFileSync(NodePath.resolve(repo, entry.upstream), "utf8"),
          entry,
        ),
        map: null,
      };
    },
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html
          .replace(/<title>[^<]*<\/title>/, "<title>Slub Code</title>")
          .replace(/<img id="boot-shell-logo"[^>]*>/, "")
          .replace('aria-label="T3 Code splash screen"', 'aria-label="Slub Code splash screen"')
          .replace(
            "</head>",
            `<style>
              #boot-shell:has(> #boot-shell-card) {
                background: #4a4435 url("/slub-launch-cloth.jpg") center / cover no-repeat;
                color: #f8eedb;
              }
              html.dark #boot-shell:has(> #boot-shell-card) {
                background:
                  linear-gradient(#17150ead, #17150ead),
                  #2c291d url("/slub-launch-cloth.jpg") center / cover no-repeat;
              }
              #boot-shell-card {
                position: static;
              }
              #boot-shell-progress {
                top: auto;
                bottom: max(1rem, env(safe-area-inset-bottom));
                opacity: 1;
                text-shadow: 0 1px 3px #211e16;
              }
            </style></head>`,
          )
          .replace(/<link[^>]+rel="manifest"[^>]*>/g, "")
          .replace(/<link[^>]+rel="(?:icon|apple-touch-icon)"[^>]*>/g, "")
          .replace("</head>", '<link rel="icon" href="/slub-icon.svg"></head>');
      },
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "slub-icon.svg",
        source: NodeFS.readFileSync(NodePath.resolve(slub, "assets/icon.svg"), "utf8"),
      });
      this.emitFile({
        type: "asset",
        fileName: "slub-launch-cloth.jpg",
        source: NodeFS.readFileSync(NodePath.resolve(slub, "assets/launch-cloth.jpg")),
      });
    },
  };
}
