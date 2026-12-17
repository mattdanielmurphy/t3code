// @effect-diagnostics-next-line nodeBuiltinImport:off -- A synchronous digest for step revision ids.
import * as NodeCrypto from "node:crypto";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { HtmlPreviewToolkit, HtmlRenderToolkit, type HtmlToolkit } from "./tools.ts";

const INVALID_PAGE_ERRORS = new Set([
  "HtmlRenderFileError",
  "HtmlRenderFileTooLargeError",
  "HtmlRenderImagesNotFoundError",
  "HtmlRenderImageTooLargeError",
  "HtmlRenderPageTooLargeError",
  "HtmlRenderViewportHeightError",
  "HtmlRenderDesignRoundError",
]);

const toFailure = (error: { readonly _tag: string; readonly message: string }) =>
  new OrchestratorMcpFailure({
    code: INVALID_PAGE_ERRORS.has(error._tag) ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

// The server reads the file for the caller, so only a thread that reads files without asking may
// pass a path; a supervised thread passes the HTML its provider already let it read.
const pageSource = Effect.fn("HtmlToolkit.pageSource")(function* (input: {
  readonly html?: string | undefined;
  readonly path?: string | undefined;
}) {
  if (input.html !== undefined && input.path === undefined) {
    return { html: input.html } satisfies HtmlRender.HtmlRenderSource;
  }
  if (input.path === undefined || input.html !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Pass exactly one of html or path.",
    });
  }
  const { limits } = yield* loadCaller();
  if (limits.runtimeMode !== "full-access") {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Pass html instead of path: only full-access threads may pass a path.",
    });
  }
  return { path: input.path } satisfies HtmlRender.HtmlRenderSource;
});

const handlers = {
  design_round: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "design_round");
      if (new Set(input.steps.map((step) => step.key)).size !== input.steps.length) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Step keys must be unique.",
        });
      }
      const misplaced = input.steps.find(
        (step, index) =>
          step.builtOn &&
          !input.steps.slice(0, index).some((earlier) => earlier.key === step.builtOn!.key),
      );
      if (misplaced) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `Step "${misplaced.key}" is built on "${misplaced.builtOn!.key}", which must be the key of an earlier step in this round.`,
        });
      }
      const renderer = yield* HtmlRender.HtmlRender;
      const publish = Effect.fn("DesignRound.publishOption")(function* (
        option: (typeof input.steps)[number]["X"],
      ) {
        const source = yield* pageSource(
          option.html.trimStart().startsWith("<") ? { html: option.html } : { path: option.html },
        );
        const page = yield* renderer
          .publish({ ...source, threadId: thread.threadId, title: option.title, height: 400 })
          .pipe(Effect.mapError(toFailure));
        return { title: option.title, description: option.description, page };
      });
      const optionText = (option: (typeof input.steps)[number]["X"]) => [
        option.title,
        option.description,
        option.html,
      ];
      const steps = yield* Effect.forEach(input.steps, (step) =>
        Effect.gen(function* () {
          return {
            key: step.key,
            revision: NodeCrypto.createHash("sha256")
              .update(
                [
                  step.question,
                  step.why ?? "",
                  ...optionText(step.X),
                  ...optionText(step.Y),
                  ...(step.builtOn
                    ? [
                        step.builtOn.key,
                        ...optionText(step.builtOn.ifY.X),
                        ...optionText(step.builtOn.ifY.Y),
                      ]
                    : []),
                ].join("\0"),
              )
              .digest("hex")
              .slice(0, 16),
            question: step.question,
            ...(step.why ? { why: step.why } : {}),
            X: yield* publish(step.X),
            Y: yield* publish(step.Y),
            ...(step.builtOn
              ? {
                  builtOn: {
                    key: step.builtOn.key,
                    ifY: {
                      X: yield* publish(step.builtOn.ifY.X),
                      Y: yield* publish(step.builtOn.ifY.Y),
                    },
                  },
                }
              : {}),
          };
        }),
      );
      return { htmlRender: { ...steps[0]!.X.page, designRound: { title: input.title, steps } } };
    }),
  ),
  // Local-file access limits this host browser to T3-launched agents.
  html_preview: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      const { png, ...preview } = yield* htmlRender
        .preview({ ...source, width: input.width, appearance: input.appearance })
        .pipe(Effect.mapError(toFailure));
      return {
        ...preview,
        screenshot: {
          mimeType: "image/png" as const,
          data: png,
          width: preview.width,
          height: preview.capturedHeight,
        },
      };
    }),
  ),
  html_render: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "html_render");
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      const reference = yield* htmlRender
        .publish({
          ...source,
          threadId: thread.threadId,
          title: input.title,
          height: input.height,
          rejectDesignOptions: true,
        })
        .pipe(Effect.mapError(toFailure));
      return {
        htmlRender: reference,
        message:
          "Shown to the reader above your reply. Don't mention or describe the page; reply with only what it doesn't already say.",
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof HtmlToolkit.tools>;

export const layerPreview = McpToolAccess.toLayer(HtmlPreviewToolkit, {
  html_preview: handlers.html_preview,
});

export const layerRender = McpToolAccess.toLayer(HtmlRenderToolkit, {
  html_render: handlers.html_render,
  design_round: handlers.design_round,
});
