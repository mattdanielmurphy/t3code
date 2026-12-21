import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";
import { use, useMemo, useState, type ReactNode } from "react";
import type { MessagesTimelineRow } from "../web/src/components/chat/MessagesTimeline.logic";
import { TimelineRowActivityCtx } from "../web/src/components/chat/timelineRowContext";
import { TimelineSystemDivider } from "../web/src/components/chat/TimelineSystemDivider";
import { readThreadTurnItems } from "../web/src/state/entities";
import { cn } from "../web/src/lib/utils";
import { isHandoffPrompt } from "./newThreadContract.ts";

type TurnItems = ReturnType<typeof readThreadTurnItems>;
const handoffRunsByItems = new WeakMap<TurnItems, ReadonlySet<string>>();

/** Runs started by `/new`'s brief request; computed once per turn-item list. */
function handoffRuns(items: TurnItems): ReadonlySet<string> {
  const cached = handoffRunsByItems.get(items);
  if (cached) return cached;
  const runs = new Set<string>();
  for (const { item } of items) {
    if (
      item.type === "user_message" &&
      item.runId !== null &&
      item.messageId.startsWith("slub-new:") &&
      isHandoffPrompt(item.text)
    )
      runs.add(item.runId);
  }
  handoffRunsByItems.set(items, runs);
  return runs;
}

export function isHandoffRun(threadRef: ScopedThreadRef | null, runId: string | null | undefined) {
  if (threadRef === null || runId == null) return false;
  return handoffRuns(readThreadTurnItems(threadRef)).has(runId);
}

/** Keep the command visible until the brief takes its place. Only suppress
 * generic progress for the same active run, never a later reply. */
export function useHandoffTimelineRows(rows: MessagesTimelineRow[], activeRunId?: string | null) {
  return useMemo(() => handoffTimelineRows(rows, activeRunId), [rows, activeRunId]);
}

function handoffTimelineRows(rows: MessagesTimelineRow[], activeRunId?: string | null) {
  const prompts = new Set<string>();
  const replies = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "message") continue;
    const item = row.projectedItem?.item;
    if (!item?.runId) continue;
    if (
      item.type === "user_message" &&
      item.messageId.startsWith("slub-new:") &&
      isHandoffPrompt(item.text)
    ) {
      prompts.add(item.runId);
    } else if (item.type === "assistant_message" && prompts.has(item.runId) && !item.streaming) {
      replies.add(item.runId);
    }
  }
  if (!prompts.size) return rows;
  const active = activeRunId && prompts.has(activeRunId);
  return rows.filter((row) => {
    if (row.kind === "message") {
      const item = row.projectedItem?.item;
      if (
        item?.type === "assistant_message" &&
        item.streaming &&
        item.runId &&
        prompts.has(item.runId)
      )
        return false;
      return !(
        item?.type === "user_message" &&
        item.runId &&
        replies.has(item.runId) &&
        item.messageId.startsWith("slub-new:")
      );
    }
    if (!active) return true;
    if (row.kind === "working") return Boolean(row.compacting);
    if (row.kind === "rolling-catch-up" && row.workingSince !== undefined)
      return row.lines.length > 0 || Boolean(row.steps?.length || row.liveEntry);
    return row.kind !== "thinking" || Boolean(row.label || row.groupId);
  });
}

/** Replaces the long brief request bubble with one divider line. */
export function SlubHandoffPromptRow(props: {
  readonly text: string;
  readonly runId: string | null | undefined;
}) {
  const activity = use(TimelineRowActivityCtx);
  const active = activity.isWorking && props.runId === activity.latestRunId;
  const gt = useGT();
  const focus = /Focus requested by the user \(guides the brief\):\n([\s\S]*)$/.exec(
    props.text,
  )?.[1];
  return (
    <TimelineSystemDivider
      icon={RefreshCwIcon}
      label={active ? gt("Preparing a fresh session…") : gt("Fresh session requested")}
      detail={focus?.trim() || null}
    />
  );
}

/** The brief folds itself: open while it streams is noise, so it shows as one line either way. */
export function SlubHandoffBriefRow(props: {
  readonly streaming: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="min-w-0 px-1 py-0.5">
      <button
        type="button"
        aria-expanded={expanded}
        data-scroll-anchor-ignore
        onClick={() => setExpanded((value) => !value)}
        className="flex min-w-0 items-center gap-1.5 rounded-md py-1 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {props.streaming ? <LoaderIcon className="size-3.5 shrink-0 animate-spin" /> : null}
        <span className="truncate">
          {props.streaming ? gt("Preparing a fresh session…") : gt("View handoff")}
        </span>
        <ChevronDownIcon
          className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")}
        />
      </button>
      {expanded ? <div className="mt-1 border-s-2 border-border ps-3">{props.children}</div> : null}
    </div>
  );
}
