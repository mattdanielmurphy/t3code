import type { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { LoaderCircleIcon, SpellCheckIcon } from "lucide-react";
import { useState } from "react";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { Button } from "../web/src/components/ui/button";
import {
  AMBIGUITY_PROMPT_LIMIT,
  ambiguityRange,
  type AmbiguityCheckInput,
  type AmbiguityCheckResult,
} from "./ambiguityCheck";

const commands = serverEnvironment as unknown as {
  readonly slubAmbiguityCheck: AtomCommand<
    { readonly environmentId: EnvironmentId; readonly input: AmbiguityCheckInput },
    AmbiguityCheckResult,
    unknown
  >;
};

export function AmbiguityReview({
  draft,
  environmentId,
  apply,
  besideAttachment,
}: {
  readonly draft: string;
  readonly environmentId: EnvironmentId;
  readonly apply: (start: number, end: number, replacement: string, excerpt: string) => boolean;
  readonly besideAttachment: boolean;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<string | null>(null);
  const [review, setReview] = useState<{ draft: string; result: AmbiguityCheckResult } | null>(
    null,
  );
  const result = review?.draft === draft ? review.result : null;
  const canCheck = draft.trim().length > 0 && draft.length <= AMBIGUITY_PROMPT_LIMIT;
  if (!canCheck) return null;

  const check = async () => {
    setReview(null);
    setPending(draft);
    try {
      const response = await runAtomCommand(
        appAtomRegistry,
        commands.slubAmbiguityCheck,
        { environmentId, input: { draft } },
        { reportFailure: false, reportDefect: false },
      );
      setReview({
        draft,
        result: response._tag === "Success" ? response.value : { status: "failed" },
      });
    } catch {
      setReview({ draft, result: { status: "failed" } });
    } finally {
      setPending(null);
    }
  };
  const flag = result?.status === "checked" ? result.flag : null;
  const message =
    result?.status === "unavailable"
      ? gt("Add a Groq or OpenRouter key in Settings to check wording.")
      : result?.status === "failed"
        ? gt("Could not check wording. Your draft is still here.")
        : result?.status === "checked" && flag === null
          ? gt("No wording stood out as ambiguous.")
          : null;
  return (
    <>
      <span
        className={
          besideAttachment
            ? "absolute end-8 top-0 flex size-8 items-center justify-center"
            : "absolute -end-2 top-0 flex h-8 w-10 items-center justify-center"
        }
      >
        <SharedTooltipTrigger
          label={gt("Check wording for ambiguity with your configured model")}
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={pending === draft ? gt("Checking wording…") : gt("Check wording")}
              disabled={pending !== null}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => void check()}
            />
          }
        >
          {pending === draft ? (
            <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
          ) : (
            <SpellCheckIcon aria-hidden="true" />
          )}
        </SharedTooltipTrigger>
      </span>
      {message ? (
        <span role="status" className="block pt-1 text-xs text-muted-foreground">
          {message}
        </span>
      ) : null}
      {flag ? (
        <span className="block pb-1 text-xs break-words">
          <span className="block py-1">
            {gt("What did you mean by")}{" "}
            <span className="font-medium underline decoration-wavy underline-offset-4">
              {flag.excerpt}
            </span>
            ?
          </span>
          <span className="flex flex-wrap gap-1.5">
            {flag.readings.map((option) => (
              <Button
                key={option.label}
                type="button"
                size="xs"
                variant="outline"
                title={option.replacement}
                onClick={() => {
                  const range = ambiguityRange(draft, flag);
                  if (range && apply(range.start, range.end, option.replacement, flag.excerpt)) {
                    setReview(null);
                  }
                }}
              >
                {option.label}
              </Button>
            ))}
            <Button type="button" size="xs" variant="ghost-muted" onClick={() => setReview(null)}>
              {gt("Keep wording")}
            </Button>
          </span>
        </span>
      ) : null}
    </>
  );
}
