import {
  DesignRound,
  DesignRoundStep,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFileName,
  htmlRenderFrameHeight,
} from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react";
import {
  BanIcon,
  CheckIcon,
  CircleHelpIcon,
  CircleSlashIcon,
  EqualIcon,
  MessageSquareIcon,
  SquareDashedMousePointerIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import * as Schema from "effect/Schema";
import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HtmlRenderCanvas } from "./HtmlRenderCanvas";
import { HtmlRenderDialog } from "./HtmlRenderDialog";

const Choice = Schema.Literals(["X", "Y", "Not sure", "Like both", "Like neither"]);
type Choice = typeof Choice.Type;
const SavedRound = Schema.Struct({
  source: Schema.String,
  round: Schema.Struct({ title: Schema.String, steps: Schema.Array(DesignRoundStep) }),
  answers: Schema.Record(Schema.String, Choice),
  submitted: Schema.optional(Schema.Boolean),
  sent: Schema.optional(Schema.Record(Schema.String, Choice)),
  notes: Schema.optional(Schema.Array(Schema.String)),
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
type Answers = Readonly<Record<string, Choice>>;

/**
 * Every step is drawn before anything is picked. A step built on an earlier step carries a
 * version drawn on each of that step's options, so the one shown matches the earlier pick.
 * "Like both", "Like neither" and "Not sure" keep the version drawn on X.
 */
function shownOptions(
  step: Step,
  steps: readonly Step[],
  answers: Answers,
  seen: ReadonlySet<Step> = new Set(),
): {
  X: Step["X"];
  Y: Step["Y"];
  basis: { step: Step; on: "X" | "Y"; title: string; followsPick: boolean } | null;
} {
  if (!step.builtOn) return { X: step.X, Y: step.Y, basis: null };
  const { key, ifY } = step.builtOn;
  const candidates = steps.filter((entry) => entry !== step && entry.key === key);
  const base = candidates.find((entry) => answers[stepId(entry)]) ?? candidates[0];
  const answer = base ? answers[stepId(base)] : undefined;
  const on = answer === "Y" ? "Y" : "X";
  const pair = on === "Y" ? ifY : step;
  // Revised rounds keep older steps, so guard against a loop across revisions.
  if (!base || seen.has(base)) return { X: pair.X, Y: pair.Y, basis: null };
  const baseShown = shownOptions(base, steps, answers, new Set([...seen, step]));
  return {
    X: pair.X,
    Y: pair.Y,
    basis: { step: base, on, title: baseShown[on].title, followsPick: answer === on },
  };
}

const pickedText = (choice: Choice, options: ReturnType<typeof shownOptions>) =>
  choice === "X" || choice === "Y" ? `${choice} · ${options[choice].title}` : choice;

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
      ...saved,
      source,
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
  const active = round.steps.find((step) => !answers[stepId(step)]);
  const visible = round.steps.filter((step) => answers[stepId(step)] || step === active);
  const disabled = !props.onSend || sending;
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
  const notes = saved.notes ?? [];
  const done = round.steps.every((entry) => answers[stepId(entry)]);
  const moved = (entry: Step) => saved.sent?.[stepId(entry)] !== answers[stepId(entry)];
  // A built-on step whose earlier pick changed now shows other drawings, so it goes out again too.
  const changed = round.steps.filter((entry) => {
    const basis = shownOptions(entry, round.steps, answers).basis;
    return moved(entry) || (basis !== null && moved(basis.step));
  });
  const pending = done && (notes.length > 0 || changed.length > 0);
  // Picks, comments and marks stay local; one message goes out per Send so the agent runs once.
  const pick = (step: Step, choice: Choice) =>
    setSaved({ ...saved, answers: { ...answers, [stepId(step)]: choice } });
  const note = (step: Step, text: string) =>
    setSaved({ ...saved, notes: [...notes, `${step.key} · ${step.question}: ${text}`] });
  // Name the option as well as its letter, and the earlier pick a built-on step was drawn on.
  const answerLine = (entry: Step) => {
    const options = shownOptions(entry, round.steps, answers);
    const answer = answers[stepId(entry)];
    const picked = answer ? pickedText(answer, options) : "";
    const basis = options.basis
      ? ` (drawn on ${options.basis.step.key}: ${options.basis.on} · ${options.basis.title})`
      : "";
    return `- ${entry.key} · ${entry.question}: ${picked}${basis}`;
  };
  const submit = async () => {
    const steps = saved.submitted ? changed : round.steps;
    const summary = steps.map(answerLine).join("\n");
    const heading = saved.submitted ? "Changed answers" : "Answers";
    const text = [
      `## ${heading}\n\nDesign round: ${props.round.title}`,
      summary,
      notes.length ? `Notes:\n${notes.map((entry) => `- ${entry}`).join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (!(await send(text))) return;
    setSaved({ ...saved, submitted: true, sent: answers, notes: [] });
  };
  const middle = [
    ["Not sure", CircleHelpIcon, gt("Not sure")],
    ["Like both", EqualIcon, gt("Like both")],
    ["Like neither", CircleSlashIcon, gt("Like neither")],
  ] as const;
  return (
    <section
      aria-label={props.round.title}
      className="@container/design-round space-y-3 text-card-foreground"
    >
      <h3 className="text-sm font-medium">{props.round.title}</h3>
      {visible.map((step, index) => {
        const answer = answers[stepId(step)];
        const options = shownOptions(step, round.steps, answers);
        const basis = options.basis;
        const baseNumber = basis ? visible.indexOf(basis.step) + 1 : 0;
        return (
          <div key={stepId(step)} className="space-y-2 rounded-lg border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-sm">
              {answer ? <CheckIcon className="size-4 shrink-0 text-primary" /> : null}
              {gt("Step {number} · {question}", { number: index + 1, question: step.question })}
            </p>
            {step.why ? <p className="text-xs text-muted-foreground">{step.why}</p> : null}
            {basis && baseNumber > 0 ? (
              <p className="text-xs text-muted-foreground">
                {basis.followsPick
                  ? gt("Drawn with your step {number} pick: {option}", {
                      number: baseNumber,
                      option: basis.title,
                    })
                  : gt("Drawn with step {number}'s X: {option}", {
                      number: baseNumber,
                      option: basis.title,
                    })}
              </p>
            ) : null}
            <div className="grid grid-cols-1 items-start gap-3 @[62rem]/design-round:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {(["X", "Y"] as const).map((label) => (
                <DesignOption
                  // A different drawing is a different option: its iframe, zoom and marks start fresh.
                  key={`${label}:${options[label].page.attachmentId}`}
                  option={options[label]}
                  label={label}
                  picked={answer === label}
                  environmentId={props.environmentId}
                  threadRef={props.threadRef}
                  disabled={disabled}
                  onPick={() => pick(step, label)}
                  onComment={(text) =>
                    note(step, `Comment on ${pickedText(label, options)}: ${text}`)
                  }
                  onHate={() => note(step, `I hate ${pickedText(label, options)}`)}
                  className={label === "X" ? "order-1" : "order-2 @[62rem]/design-round:order-3"}
                />
              ))}
              <div className="order-3 flex items-center justify-center gap-2 self-stretch border-t border-border pt-2 @[62rem]/design-round:order-2 @[62rem]/design-round:flex-col @[62rem]/design-round:justify-start @[62rem]/design-round:border-x @[62rem]/design-round:border-t-0 @[62rem]/design-round:px-1.5 @[62rem]/design-round:pt-10">
                {middle.map(([choice, Icon, title]) => (
                  <Tooltip key={choice}>
                    <TooltipTrigger
                      render={
                        <Button
                          aria-label={title}
                          aria-pressed={answer === choice}
                          size="icon"
                          variant={answer === choice ? "default" : "ghost"}
                          disabled={disabled}
                          onClick={() => pick(step, choice)}
                        />
                      }
                    >
                      <Icon className="size-5" />
                    </TooltipTrigger>
                    <TooltipPopup side="right">{title}</TooltipPopup>
                  </Tooltip>
                ))}
              </div>
            </div>
          </div>
        );
      })}
      {pending || notes.length > 0 ? (
        <div className="flex items-center gap-2">
          {pending ? (
            <Button disabled={disabled} onClick={() => void submit()}>
              {saved.submitted ? <T>Send changes</T> : <T>Send answers</T>}
            </Button>
          ) : null}
          {notes.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {gt("{count} notes go with your answers", { count: notes.length })}
            </span>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not send feedback. Try again.</T>
        </p>
      ) : null}
    </section>
  );
}

function DesignOption(props: {
  option: Step["X"];
  label: "X" | "Y";
  picked: boolean;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  disabled: boolean;
  onPick: () => void;
  onComment: (text: string) => void;
  onHate: () => void;
  className?: string;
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
  const [width, setWidth] = useState(HTML_RENDER_COLUMN_WIDTH);
  const [height, setHeight] = useState<number>();
  const scale = Math.min(1, width / HTML_RENDER_COLUMN_WIDTH);
  const pageHeight = htmlRenderFrameHeight(option.page, HTML_RENDER_COLUMN_WIDTH, height);
  const measure = (element: HTMLDivElement) => {
    setWidth(element.clientWidth);
    return observeResize(element, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  };
  const sendComment = () => {
    const text = `${comment}${box ? `\nBox (fractions of the option): ${JSON.stringify(box)}` : ""}`;
    props.onComment(text);
    setComment("");
    setCommenting(false);
    setBox(null);
  };
  const tools = [
    [gt("Comment"), MessageSquareIcon, () => setCommenting(true)],
    [gt("Mark up"), SquareDashedMousePointerIcon, () => setMarkup((value) => !value)],
    [gt("I hate this"), BanIcon, props.onHate],
  ] as const;
  const annotation = box ? (
    <div
      role="img"
      aria-label={gt("Marked area")}
      className="pointer-events-none absolute border-2 border-primary bg-primary/10"
      style={{
        left: `${box.x * 100}%`,
        top: `${box.y * 100}%`,
        width: `${box.width * 100}%`,
        height: `${box.height * 100}%`,
      }}
    />
  ) : null;
  return (
    <div className={cn("group/option min-w-0 space-y-1", props.className)}>
      <p className="text-xs font-medium">
        {props.label} · {option.title}
      </p>
      <p className="text-xs text-muted-foreground">{option.description}</p>
      <div
        ref={measure}
        className={cn(
          "relative overflow-hidden rounded-md border border-border",
          props.picked && "ring-2 ring-primary ring-offset-2 ring-offset-card",
        )}
        style={{ maxWidth: HTML_RENDER_COLUMN_WIDTH + 2 }}
      >
        <HtmlRenderCanvas height={pageHeight} scale={scale} overlay={annotation}>
          {asset._tag === "Success" ? (
            <HtmlRenderDocument
              src={asset.url}
              title={option.title}
              threadRef={props.threadRef}
              className="pointer-events-none block size-full"
              onContentHeight={setHeight}
            />
          ) : (
            <span className="p-2 text-xs text-muted-foreground">
              <T>Loading preview…</T>
            </span>
          )}
        </HtmlRenderCanvas>
        <button
          type="button"
          aria-label={gt("Zoom {option}", { option: props.label })}
          className="absolute inset-0 cursor-zoom-in"
          onClick={() => setExpanded(true)}
        />
        {markup ? (
          <div
            role="img"
            aria-label={gt("Draw a box")}
            className="absolute inset-0 cursor-crosshair touch-none"
            onPointerDown={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setStart({
                x: (event.clientX - rect.left) / rect.width,
                y: (event.clientY - rect.top) / rect.height,
              });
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
        <span
          aria-label={gt("Shown at this size")}
          className="pointer-events-none absolute bottom-1.5 start-1.5 rounded bg-popover/90 px-1.5 py-0.5 text-xs tabular-nums text-popover-foreground ring-1 ring-border"
        >
          {Math.round(scale * 100)}%
        </span>
        {props.picked ? (
          <span className="pointer-events-none absolute start-1.5 top-1.5 flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">
            <CheckIcon className="size-3.5" />
            <T>Picked</T>
          </span>
        ) : null}
        <div className="pointer-events-none absolute end-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity group-focus-within/option:opacity-100 group-hover/option:opacity-100 pointer-coarse:opacity-100">
          {tools.map(([title, Icon, onClick]) => (
            <Tooltip key={title}>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`${title} · ${props.label}`}
                    className="pointer-events-auto"
                    variant="glass"
                    size="icon"
                    disabled={props.disabled}
                    onClick={onClick}
                  />
                }
              >
                <Icon className="size-5" />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{title}</TooltipPopup>
            </Tooltip>
          ))}
        </div>
        {props.picked ? null : (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center opacity-0 transition-opacity group-focus-within/option:opacity-100 group-hover/option:opacity-100 pointer-coarse:opacity-100">
            <Button
              className="pointer-events-auto"
              aria-label={gt("Pick {option}", { option: props.label })}
              disabled={props.disabled}
              onClick={props.onPick}
            >
              <CheckIcon className="size-4" />
              <T>Pick</T>
            </Button>
          </div>
        )}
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
            <Button size="xs" disabled={props.disabled || !comment.trim()} onClick={sendComment}>
              <T>Add comment</T>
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
          fixedCanvas={{ height: pageHeight, overlay: annotation }}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}
