import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useGT } from "gt-react";
import { MicIcon, SaveIcon } from "lucide-react";
import { createContext, use, type ReactNode } from "react";
import { ComposerControl, ComposerControlIcon } from "../web/src/components/chat/ComposerControl";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { cn } from "../web/src/lib/utils";

/**
 * Settle and Save as draft, handed from the composer to the Send button so the three render as
 * one control. Either is null while there is nothing to finish.
 */
interface FinishActions {
  readonly settle: ReactNode;
  readonly save: ReactNode;
  readonly separateSave: boolean;
}

const FinishSlots = createContext<FinishActions | null>(null);

export function ComposerFinishSlots(
  props: FinishActions & {
    readonly children: ReactNode;
  },
) {
  const { settle, save, separateSave, children } = props;
  return <FinishSlots value={{ settle, save, separateSave }}>{children}</FinishSlots>;
}

/** Wraps the Send button; Settle grows out of its left side and Save out of its right. */
export function ComposerFinishPill(props: {
  readonly children: ReactNode;
  readonly showSegments?: boolean;
}) {
  const slots = use(FinishSlots);
  const settle = props.showSegments === false ? null : (slots?.settle ?? null);
  const save = props.showSegments === false ? null : (slots?.save ?? null);
  const separateSave = slots?.separateSave === true;
  return (
    <span
      data-slub-finish-pill="true"
      className={cn("inline-flex shrink-0 items-center", separateSave && "gap-2")}
    >
      <span
        className={cn(
          "inline-flex items-center rounded-s-full",
          (save === null || separateSave) && "rounded-e-full",
          (settle !== null || save !== null) && "bg-message-action/16",
        )}
      >
        {settle !== null ? <Segment>{settle}</Segment> : null}
        <span className="relative inline-flex">{props.children}</span>
      </span>
      <span className="inline-flex w-10 shrink-0">
        {save !== null ? (
          <Segment
            className={cn(
              "bg-message-action/16",
              separateSave ? "rounded-full [&_button]:rounded-full" : "rounded-e-full",
            )}
          >
            {save}
          </Segment>
        ) : null}
      </span>
    </span>
  );
}

/** Grows from zero width on mount; the reduced-motion preference skips the transition. */
function Segment(props: { readonly children: ReactNode; readonly className?: string }) {
  return (
    <span
      data-slub-finish-segment="true"
      className={cn(
        "inline-flex max-w-40 overflow-hidden opacity-100 transition-[max-width,opacity] duration-150 ease-out motion-reduce:transition-none starting:max-w-0 starting:opacity-0",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

export function finishSegmentClassName(side: "start" | "end") {
  return cn(
    "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap font-medium text-base text-foreground/85 outline-none transition-colors hover:bg-message-action/20 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-64 aria-disabled:hover:bg-transparent sm:h-8 sm:text-sm [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    side === "start" ? "rounded-s-full ps-3 pe-2.5" : "w-10 rounded-e-full",
  );
}

/** A segment's text label; a narrow composer keeps only the icon so the model name has room. */
export const finishSegmentLabelClassName = "@max-[30rem]/composer-surface:sr-only";

/** Keeps the prompt as a draft, the same as the save-draft shortcut. */
export function FinishSaveDraftButton(props: {
  readonly shortcutLabel: string | null;
  readonly onSaveDraft: () => void;
}) {
  const gt = useGT();
  const label = gt("Save as draft");
  return (
    <SharedTooltipTrigger
      label={props.shortcutLabel ? `${label} (${props.shortcutLabel})` : label}
      render={
        <button
          type="button"
          className={finishSegmentClassName("end")}
          aria-label={label}
          onPointerDown={(event) => event.preventDefault()}
          onClick={props.onSaveDraft}
        >
          <SaveIcon aria-hidden="true" />
        </button>
      }
    />
  );
}

/** The idle dictation button, drawn as a composer chip so it matches the model and effort chips. */
export function ComposerMicControl(props: {
  readonly state: VoiceInputState;
  readonly shortcutLabel: string | null;
  readonly disabled: boolean;
  readonly onStart: () => void;
}) {
  const gt = useGT();
  if (props.state.phase !== "idle") return null;
  const label = gt("Start voice input");
  return (
    <SharedTooltipTrigger
      label={props.shortcutLabel ? `${label} (${props.shortcutLabel})` : label}
      render={
        <ComposerControl
          className="px-1.5"
          aria-label={label}
          disabled={props.disabled}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!props.disabled) props.onStart();
          }}
        />
      }
    >
      <ComposerControlIcon icon={MicIcon} />
    </SharedTooltipTrigger>
  );
}
