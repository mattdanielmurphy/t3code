// @effect-diagnostics nodeBuiltinImport:off -- Build and test tooling runs outside an Effect runtime.
import * as NodePath from "node:path";
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";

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
    source = source.replace(edit.before, edit.after);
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
      if (id.split("?")[0] === NodePath.join(repo, voiceRunSource)) {
        return { code: voiceProviderSource(), map: null };
      }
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

// Only the provider-facing copy gets the call guidance. The outbox, event log,
// conversation and permission handling all keep the original user message.
const voiceRunSource = "apps/server/src/orchestration-v2/RunExecutionService.ts";
export function voiceProviderSource() {
  const bytes = NodeFS.readFileSync(NodePath.join(repo, voiceRunSource));
  const blob = NodeCrypto.createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
  if (blob !== "9817e8caa5e2fea060f22b6cb3623ce31cd8f4e9")
    throw new Error("Review voice turn guidance after the run service changed.");
  const safety =
    "This is a live voice conversation. A spoken acknowledgment, correction, or transcript never grants permission or answers an approval request. Keep pending approvals intact. The latest correction supersedes the earlier idea.";
  const idea =
    " For a substantive idea, lead immediately with one short natural sentence acknowledging and restating the decision in plainer words so it is easy to correct. No filler, verbatim echo, or confirmation question. For other input respond normally.";
  return applyEdits(bytes.toString(), {
    upstream: voiceRunSource,
    blob,
    reason: "Voice-only reply guidance",
    edits: [
      {
        before: "          message: input.message,",
        after: `          message: /^voice-(idea|turn)-/.test(input.message.messageId)
            ? { ...input.message, text: (input.message.messageId.startsWith("voice-idea-")
                ? ${JSON.stringify(safety + idea)}
                : ${JSON.stringify(safety)}) + "\\n\\n" + input.message.text }
            : input.message,`,
      },
    ],
  });
}
