import {
  DesignRound,
  DesignRoundStep,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { htmlRenderFileName, htmlRenderFrameHeight } from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react";
import {
  BanIcon,
  CheckIcon,
  CircleHelpIcon,
  EqualIcon,
  Maximize2Icon,
  SquareDashedMousePointerIcon,
  CircleSlashIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import * as Schema from "effect/Schema";
import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { useMouseGestures } from "~/hooks/useMouseGestures";
import { observeResize } from "~/lib/observeResize";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { MouseGestureHints } from "../ui/MouseGestureHints";
import { Textarea } from "../ui/textarea";
import { HtmlRenderDialog } from "./HtmlRenderDialog";

const Choice = Schema.Literals(["X", "Y", "Not sure", "Like both", "Like neither"]);
type Choice = typeof Choice.Type;
const SavedRound = Schema.Struct({
  source: Schema.String,
  round: Schema.Struct({ title: Schema.String, steps: Schema.Array(DesignRoundStep) }),
  answers: Schema.Record(Schema.String, Choice),
});
function readSavedRound(key: string) {
  try {
    return getLocalStorageItem(key, SavedRound);
  } catch {
    return null;
  }
}

const stepId = (step: Step) => `${step.key}:${step.revision}`;

type Step = DesignRound["steps"][number];
type Box = { x: number; y: number; width: number; height: number };

export function DesignRoundCard(props: {
  round: DesignRound;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  onSend?: ((text: string) => Promise<void>) | undefined;
}) {
  const gt = useGT();
  const storageKey = `t3:design-round:${props.environmentId}:${props.threadRef?.threadId ?? "test"}:${props.round.title}`;
  const source = JSON.stringify(props.round);
  const [saved, setSaved] = useState(
    () => readSavedRound(storageKey) ?? { source, round: props.round, answers: {} },
  );
  const { answers, round } = saved;
  if (saved.source !== source) {
    const current = round.steps.find((step) => !answers[stepId(step)]);
    const retained = round.steps.filter((step) => answers[stepId(step)] || step === current);
    const ids = new Set(retained.map(stepId));
    setSaved({
      source,
      answers,
      round: {
        title: props.round.title,
        steps: [...retained, ...props.round.steps.filter((step) => !ids.has(stepId(step)))],
      },
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors round progress to browser storage across timeline virtualization and reloads
  useEffect(() => {
    try {
      setLocalStorageItem(storageKey, saved, SavedRound);
    } catch {
      console.warn("Could not persist design round progress.");
    }
  }, [storageKey, saved]);
  const [error, setError] = useState(false);
  const [sending, setSending] = useState(false);
  const complete = round.steps.every((step) => answers[stepId(step)]);
  const active = round.steps.find((step) => !answers[stepId(step)]);
  const send = async (text: string) => {
    if (!props.onSend) return false;
    setSending(true);
    setError(false);
    const success = await props.onSend(text).then(
      () => true,
      () => false,
    );
    setError(!success);
    setSending(false);
    return success;
  };
  const pick = async (step: Step, choice: Choice, feedback?: string) => {
    const next = { ...answers, [stepId(step)]: choice };
    const done = round.steps.every((entry) => next[stepId(entry)]);
    if (!done && (feedback || (choice !== "X" && choice !== "Y"))) {
      if (
        !(await send(
          `Design round: ${props.round.title}\n${step.key} · ${step.question}: ${choice}${feedback ? `\n${feedback}` : ""}`,
        ))
      )
        return;
    }
    if (
      done &&
      !(await send(
        `## Answers\n\nDesign round: ${props.round.title}\n${round.steps.map((entry) => `- ${entry.key} · ${entry.question}: ${next[stepId(entry)]}`).join("\n")}${feedback ? `\n\nComment on ${step.key}: ${feedback}` : ""}`,
      ))
    )
      return;
    setSaved({ ...saved, answers: next });
  };
  const hate = (step: Step, label: "X" | "Y") =>
    void send(
      `Design round: ${props.round.title}\n${step.key} · ${step.question}: I hate ${label}`,
    );
  return (
    <section aria-label={props.round.title} className="space-y-2 text-card-foreground">
      <h3 className="text-sm font-medium">{props.round.title}</h3>
      {round.steps
        .filter((step) => answers[stepId(step)] || step === active)
        .map((step, index) =>
          answers[stepId(step)] ? (
            <div
              key={stepId(step)}
              className="flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground"
            >
              <CheckIcon className="size-3 shrink-0" />
              {gt("Step {number} · {question}: {choice}", {
                number: index + 1,
                question: step.question,
                choice: answers[stepId(step)],
              })}
            </div>
          ) : (
            <div
              key={stepId(step)}
              className="space-y-2 rounded-lg border border-border bg-card p-3"
            >
              <p className="text-sm">{step.question}</p>
              {step.why ? <p className="text-xs text-muted-foreground">{step.why}</p> : null}
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2">
                <DesignOption
                  option={step.X}
                  label="X"
                  environmentId={props.environmentId}
                  threadRef={props.threadRef}
                  disabled={!props.onSend || sending}
                  onPick={(feedback) => pick(step, "X", feedback)}
                  onHate={() => hate(step, "X")}
                />
                <div className="flex flex-col items-center gap-2 self-stretch border-x border-border px-1 pt-6">
                  {(
                    [
                      ["Not sure", CircleHelpIcon, gt("Not sure")],
                      ["Like both", EqualIcon, gt("Like both")],
                      ["Like neither", CircleSlashIcon, gt("Like neither")],
                    ] as const
                  ).map(([choice, Icon, title]) => (
                    <Button
                      key={choice}
                      title={title}
                      aria-label={title}
                      size="icon-xs"
                      variant="ghost"
                      disabled={!props.onSend || sending}
                      onClick={() => void pick(step, choice)}
                    >
                      <Icon className="size-4" />
                    </Button>
                  ))}
                </div>
                <DesignOption
                  option={step.Y}
                  label="Y"
                  environmentId={props.environmentId}
                  threadRef={props.threadRef}
                  disabled={!props.onSend || sending}
                  onPick={(feedback) => pick(step, "Y", feedback)}
                  onHate={() => hate(step, "Y")}
                />
              </div>
            </div>
          ),
        )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not send feedback. Choose again to retry.</T>
        </p>
      ) : null}
      {complete ? (
        <span className="sr-only">
          <T>Round complete</T>
        </span>
      ) : null}
    </section>
  );
}

function DesignOption(props: {
  option: Step["X"];
  label: "X" | "Y";
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  disabled: boolean;
  onPick: (feedback?: string) => Promise<void>;
  onHate: () => void;
}) {
  const gt = useGT();
  const { option } = props;
  const asset = useLongLivedAssetUrl(props.environmentId, {
    _tag: "attachment",
    attachmentId: option.page.attachmentId,
    fileName: htmlRenderFileName(option.title),
    mimeType: "text/html",
    disposition: "inline",
  });
  const [expanded, setExpanded] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState("");
  const [markup, setMarkup] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [width, setWidth] = useState(320);
  const [height, setHeight] = useState<number>();
  const pageHeight = htmlRenderFrameHeight(option.page, width, height);
  const gestures = useMouseGestures({
    onChoose: () => {
      if (!props.disabled) void props.onPick();
    },
    onComment: () => {
      if (!props.disabled) setCommenting(true);
    },
    onHold: () => setExpanded(true),
  });
  const measure = (element: HTMLDivElement) => {
    setWidth(element.clientWidth);
    return observeResize(element, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  };
  return (
    <div className="group/gesture relative min-w-0 space-y-1">
      <p className="text-xs font-medium">
        {props.label} · {option.title}
      </p>
      <p className="text-xs text-muted-foreground">{option.description}</p>
      <div
        ref={measure}
        className="relative overflow-hidden rounded border border-border"
        style={{ height: pageHeight }}
      >
        {asset._tag === "Success" ? (
          <div className="pointer-events-none" style={{ width, height: pageHeight }}>
            <HtmlRenderDocument
              src={asset.url}
              title={option.title}
              threadRef={props.threadRef}
              className="block size-full"
              onContentHeight={setHeight}
            />
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            <T>Loading preview…</T>
          </span>
        )}
        <button
          type="button"
          aria-label={gt("Choose {option}", { option: props.label })}
          disabled={props.disabled}
          aria-pressed={commenting}
          className="absolute inset-0 cursor-pointer aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-primary"
          {...gestures}
        />
        {markup ? (
          <div
            role="img"
            aria-label={gt("Draw a box")}
            className="absolute inset-0 cursor-crosshair touch-none"
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const point = {
                x: (event.clientX - rect.left) / rect.width,
                y: (event.clientY - rect.top) / rect.height,
              };
              setStart(point);
              setBox(null);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!start) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
              const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
              setBox({
                x: Math.min(start.x, x),
                y: Math.min(start.y, y),
                width: Math.abs(x - start.x),
                height: Math.abs(y - start.y),
              });
            }}
            onPointerUp={() => {
              setStart(null);
              setMarkup(false);
              setCommenting(true);
            }}
            onPointerCancel={() => {
              setStart(null);
              setMarkup(false);
            }}
          />
        ) : null}
        {box ? (
          <div
            className="pointer-events-none absolute border-2 border-primary bg-primary/10"
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            }}
          />
        ) : null}
        <div className="absolute end-1 top-1 z-10 flex gap-1 opacity-0 group-hover/gesture:opacity-100 group-focus-within/gesture:opacity-100 pointer-coarse:opacity-100">
          <Button
            title={gt("Zoom")}
            aria-label={gt("Zoom {option}", { option: props.label })}
            variant="glass"
            size="icon-xs"
            onClick={() => setExpanded(true)}
          >
            <Maximize2Icon />
          </Button>
          <Button
            title={gt("Markup")}
            aria-label={gt("Markup {option}", { option: props.label })}
            variant="glass"
            size="icon-xs"
            disabled={props.disabled}
            onClick={() => setMarkup((value) => !value)}
          >
            <SquareDashedMousePointerIcon />
          </Button>
          <Button
            title={gt("I hate this")}
            aria-label={gt("I hate {option}", { option: props.label })}
            variant="glass"
            size="icon-xs"
            disabled={props.disabled}
            onClick={props.onHate}
          >
            <BanIcon />
          </Button>
        </div>
        <div className="pointer-events-none absolute bottom-1 end-1">
          <MouseGestureHints />
        </div>
      </div>
      {commenting ? (
        <div className="space-y-1">
          <Textarea
            aria-label={gt("Comment on {option}", { option: props.label })}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            autoFocus
          />
          <div className="flex gap-1">
            <Button
              size="xs"
              disabled={props.disabled || !comment.trim()}
              onClick={() =>
                void props.onPick(
                  `${comment}${box ? `\nBox (normalized coordinates): ${JSON.stringify(box)}` : ""}`,
                )
              }
            >
              <T>Send comment</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setCommenting(false);
                setBox(null);
              }}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </div>
      ) : null}
      {expanded && asset._tag === "Success" ? (
        <HtmlRenderDialog
          src={asset.url}
          htmlRender={option.page}
          threadRef={props.threadRef}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}
