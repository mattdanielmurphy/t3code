import {
  type DesignRound,
  type EnvironmentId,
  type ProjectId,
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
  MessageSquarePlusIcon,
  SquareDashedMousePointerIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { useLongLivedAssetUrl } from "~/assets/longLivedAssetUrls";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { DesignCommentField } from "./DesignCommentField";
import { HtmlRenderCanvas } from "./HtmlRenderCanvas";
import { DesignCanvasDialog } from "./DesignCanvasDialog";
import { focusThreadComposer, threadComposerForm } from "./threadComposerFocus";

import {
  designRoundScope,
  designRoundStorageKey,
  pickedText,
  shownOptions,
  stepId,
  touchDesignRound,
  useDesignRound,
  useServedDesignRound,
  type Choice,
  type Step,
} from "./designRoundSubmission";

type Box = { x: number; y: number; width: number; height: number };

function finishComment(from: Element | null, send?: boolean) {
  // Wait for the thread composer to unfold.
  requestAnimationFrame(() => {
    if (send) threadComposerForm(from)?.requestSubmit();
    else focusThreadComposer(from);
  });
}

export function DesignRoundCard(props: {
  round: DesignRound;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  canOperateThread?: boolean | undefined;
  /** The thread's inline-reply key and project, so a comment gets the composer's extras. */
  replyKey?: string | undefined;
  projectId?: ProjectId | null | undefined;
}) {
  const gt = useGT();
  const card = useRef<HTMLElement>(null);
  const [editor, setEditor] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const storageKey = designRoundStorageKey(
    props.environmentId,
    props.threadRef?.threadId,
    props.round,
  );
  const scope = designRoundScope(props.environmentId, props.threadRef?.threadId);
  const { saved, pending, enabled, update } = useDesignRound(storageKey, props.round);
  // The composer sends one round at a time. Until it has named one, assume it is this one.
  const servedKey = useServedDesignRound(scope);
  const served = servedKey === undefined || servedKey === storageKey;
  const { answers, round } = saved;
  const notes = saved.notes ?? [];
  const active = round.steps.find((step) => !answers[stepId(step)]);
  const visible = round.steps.filter((step) => answers[stepId(step)] || step === active);
  const disabled = props.canOperateThread === false;
  // A pick or note made now points the composer at this round, even when a newer round exists.
  const pick = (step: Step, choice: Choice) => {
    touchDesignRound(scope, storageKey);
    update((current) =>
      current.answers[stepId(step)] === choice
        ? current
        : { ...current, answers: { ...current.answers, [stepId(step)]: choice } },
    );
  };
  const note = (step: Step, text: string) => {
    touchDesignRound(scope, storageKey);
    update((current) => ({
      ...current,
      notes: [...(current.notes ?? []), `${step.key} · ${step.question}: ${text}`],
    }));
  };
  const middle = [
    ["Not sure", CircleHelpIcon, gt("Not sure")],
    ["Like both", EqualIcon, gt("Like both")],
    ["Like neither", CircleSlashIcon, gt("Like neither")],
  ] as const;
  return (
    <section
      ref={card}
      aria-label={props.round.title}
      className="@container/design-round space-y-3 text-card-foreground"
    >
      <h3 className="text-sm font-medium">{props.round.title}</h3>
      {visible.map((step, index) => {
        const answer = answers[stepId(step)];
        const editorKey = (choice: Choice) => JSON.stringify([stepId(step), choice]);
        const shared = middle.find(([choice]) => choice === answer);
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
                  replyKey={props.replyKey ?? null}
                  projectId={props.projectId ?? null}
                  disabled={disabled}
                  inlineCommenting={editor === editorKey(label)}
                  setCommenting={(open) => setEditor(open ? editorKey(label) : null)}
                  onPick={() => {
                    pick(step, label);
                    setEditor(null);
                  }}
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
                          onClick={() => {
                            pick(step, choice);
                            setEditor(editorKey(choice));
                          }}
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
            {shared && editor === editorKey(shared[0]) ? (
              <div
                key={editor}
                data-slub-studio-comment="true"
                className="mx-auto w-full"
                style={{ maxWidth: HTML_RENDER_COLUMN_WIDTH + 2 }}
              >
                <DesignCommentField
                  label={gt("Comment on {option}", { option: shared[2] })}
                  initial={drafts[editor] ?? ""}
                  onDraftChange={(text) => setDrafts((current) => ({ ...current, [editor]: text }))}
                  replyKey={props.replyKey ?? null}
                  environmentId={props.environmentId}
                  projectId={props.projectId ?? null}
                  disabled={disabled}
                  onCancel={() => setEditor(null)}
                  onSave={(text, options) => {
                    note(step, `Comment on ${shared[0]}: ${text.trim()}`);
                    setDrafts((current) => ({ ...current, [editor]: "" }));
                    setEditor(null);
                    finishComment(card.current, options?.send);
                  }}
                />
              </div>
            ) : null}
          </div>
        );
      })}
      {pending && served ? (
        <p className="text-xs text-muted-foreground">
          {enabled ? <T>Answers go with your next message.</T> : <T>Submit answers is off.</T>}
        </p>
      ) : null}
      {pending && !served ? (
        // Unsent answers in a round the composer is not sending: an older round, or a second
        // round with unsent answers. Nothing goes until the user asks for it.
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => touchDesignRound(scope, storageKey)}
        >
          <T>Add to next message</T>
        </Button>
      ) : null}
      {notes.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt("{count} notes go with your answers", { count: notes.length })}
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
  replyKey: string | null;
  projectId: ProjectId | null;
  inlineCommenting: boolean;
  setCommenting: (open: boolean) => void;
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
  const { inlineCommenting, setCommenting } = props;
  const [expandedAnchor, setExpandedAnchor] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // A comment closed without saving is still there when the field opens again.
  const [draft, setDraft] = useState("");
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
  const saveComment = (typed: string, options?: { send?: boolean }) => {
    const comment = typed.trim();
    if (props.disabled || !comment) return;
    const anchor =
      expandedAnchor ?? (box ? `Box (fractions of the option): ${JSON.stringify(box)}` : "");
    props.onComment(anchor ? `${comment}\n${anchor}` : comment);
    setDraft("");
    setCommenting(false);
    setExpandedAnchor(null);
    setBox(null);
    if (expanded && !options?.send) return;
    finishComment(rootRef.current, options?.send);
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
  const commenting = inlineCommenting && !expanded;
  const commentProps = {
    label: gt("Comment on {option}", { option: props.label }),
    initial: draft,
    onDraftChange: setDraft,
    replyKey: props.replyKey,
    environmentId: props.environmentId,
    projectId: props.projectId,
    disabled: props.disabled,
  };
  return (
    <div
      ref={rootRef}
      className={cn("mx-auto w-full min-w-0 space-y-1", props.className)}
      style={{ maxWidth: HTML_RENDER_COLUMN_WIDTH + 2 }}
    >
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
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1 pt-1.5">
        <Button
          size="compact"
          aria-label={gt("Pick {option}", { option: props.label })}
          aria-pressed={props.picked}
          disabled={props.disabled || props.picked}
          onClick={props.onPick}
        >
          <CheckIcon className="size-4" />
          {props.picked ? <T>Picked</T> : <T>Pick</T>}
        </Button>
        <Button
          size="compact"
          variant="outline"
          aria-label={gt("Pick {option} with comment", { option: props.label })}
          disabled={props.disabled}
          onClick={() => {
            props.onPick();
            setCommenting(true);
          }}
        >
          <MessageSquarePlusIcon className="size-4" />
          <T>Pick with comment</T>
        </Button>
        <div className="flex gap-1">
          {tools.map(([title, Icon, onClick]) => (
            <Tooltip key={title}>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={`${title} · ${props.label}`}
                    variant="ghost"
                    size="icon-sm"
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
      </div>
      {commenting ? (
        <div className="space-y-1">
          <DesignCommentField
            {...commentProps}
            onSave={saveComment}
            onCancel={() => {
              setCommenting(false);
              setBox(null);
            }}
          />
        </div>
      ) : null}
      {expanded && asset._tag === "Success" ? (
        <DesignCanvasDialog
          src={asset.url}
          title={option.title}
          threadRef={props.threadRef}
          htmlHeight={pageHeight}
          initialBox={box}
          disabled={props.disabled}
          commenting={expandedAnchor !== null}
          onComment={setExpandedAnchor}
          onCancelComment={() => setExpandedAnchor(null)}
          renderComment={(afterSave, onCancel) => (
            <DesignCommentField
              {...commentProps}
              onSave={(text, options) => {
                saveComment(text, options);
                afterSave();
              }}
              onCancel={onCancel}
            />
          )}
          onClose={() => {
            setExpandedAnchor(null);
            setExpanded(false);
          }}
        />
      ) : null}
    </div>
  );
}
