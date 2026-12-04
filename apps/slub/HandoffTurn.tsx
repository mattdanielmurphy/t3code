import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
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
    if (item.type === "user_message" && item.runId !== null && isHandoffPrompt(item.text))
      runs.add(item.runId);
  }
  handoffRunsByItems.set(items, runs);
  return runs;
}

export function isHandoffRun(threadRef: ScopedThreadRef | null, runId: string | null | undefined) {
  if (threadRef === null || runId == null) return false;
  return handoffRuns(readThreadTurnItems(threadRef)).has(runId);
}

/** Replaces the long brief request bubble with one divider line. */
export function SlubHandoffPromptRow(props: { readonly text: string }) {
  const gt = useGT();
  const focus = /Focus requested by the user \(guides the brief\):\n([\s\S]*)$/.exec(
    props.text,
  )?.[1];
  return (
    <TimelineSystemDivider
      icon={RefreshCwIcon}
      label={gt("/new · handing off to a fresh session")}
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
          {props.streaming
            ? gt("Writing handoff brief…")
            : gt("Handoff brief · your next message starts a fresh session from it")}
        </span>
        <ChevronDownIcon
          className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-180")}
        />
      </button>
      {expanded ? <div className="mt-1 border-s-2 border-border ps-3">{props.children}</div> : null}
    </div>
  );
}
