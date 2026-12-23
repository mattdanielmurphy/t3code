import { Link } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { DesignSummary, EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { LayoutGridIcon, PaletteIcon } from "lucide-react";
import { type DesignFocus, useThreadModeStore } from "../../threadModeStore";
import { useThreadDesigns } from "../designs/designsState";
import type { TimelineEntry } from "../../session-logic";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { DesignRoundCard } from "./DesignRoundCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";

type HtmlRenderEntry = Extract<TimelineEntry, { kind: "html-render" }>;
type BoardEntry = Pick<HtmlRenderEntry, "id" | "htmlRender">;

/**
 * The thread's designs, newest first: design rounds, then plain previews. The timeline is live but
 * holds only the history it has loaded, so the server's list adds the older ones after it.
 */
function designBoardEntries(
  entries: ReadonlyArray<TimelineEntry>,
  saved: ReadonlyArray<DesignSummary>,
): ReadonlyArray<BoardEntry> {
  const shown: BoardEntry[] = entries
    .filter((entry): entry is HtmlRenderEntry => entry.kind === "html-render")
    .toReversed();
  const rounds = new Set(shown.map((entry) => entry.htmlRender.designRound?.title));
  const pages = new Set(shown.map((entry) => entry.htmlRender.attachmentId));
  for (const { id, page } of saved) {
    if (page === undefined || pages.has(page.attachmentId)) continue;
    if (page.designRound !== undefined && rounds.has(page.designRound.title)) continue;
    shown.push({ id, htmlRender: page });
  }
  return [
    ...shown.filter((entry) => entry.htmlRender.designRound),
    ...shown.filter((entry) => !entry.htmlRender.designRound),
  ];
}

function isFocused(focus: DesignFocus, { htmlRender }: BoardEntry) {
  return focus.roundTitle === null
    ? htmlRender.attachmentId === focus.attachmentId
    : htmlRender.designRound?.title === focus.roundTitle;
}

/**
 * Design mode of a thread. It lays the thread's design rounds and previews out on their own,
 * over the conversation, which stays mounted underneath. Picks and notes use the same store as
 * the cards in the conversation, so the composer below sends them with the next message.
 */
export function DesignBoard(props: {
  entries: ReadonlyArray<TimelineEntry>;
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef;
  canOperateThread: boolean;
  replyKey: string;
  projectId: ProjectId | null;
  bottomInset: number;
  onShowCode: () => void;
}) {
  const saved = useThreadDesigns(props.threadRef);
  const designs = designBoardEntries(props.entries, saved);
  const threadKey = scopedThreadKey(props.threadRef);
  const focus = useThreadModeStore((state) =>
    state.focus?.threadKey === threadKey ? state.focus : null,
  );
  // The card's design can arrive after the board opens, so it scrolls when its row mounts.
  const scrollToFocus = (row: HTMLDivElement | null) => {
    if (row === null) return;
    row.scrollIntoView({ block: "start" });
    useThreadModeStore.getState().clearFocus();
  };
  const allDesigns = (
    <Button variant="outline" size="sm" render={<Link to="/design" />}>
      <LayoutGridIcon />
      <T>All designs</T>
    </Button>
  );
  return (
    <div
      data-design-board="true"
      data-testid="design-board"
      // Same side insets as the composer lane, so the board clears the details card like the thread does.
      className="chat-composer-lane absolute inset-0 z-10 overflow-y-auto bg-background"
      style={{ paddingBottom: props.bottomInset + 24 }}
    >
      {designs.length === 0 ? (
        <Empty size="compact" className="h-full">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PaletteIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>No designs in this thread yet</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Design rounds and previews from this thread show up here.</T>
            </EmptyDescription>
          </EmptyHeader>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={props.onShowCode}>
              <T>Back to Code</T>
            </Button>
            {allDesigns}
          </div>
        </Empty>
      ) : (
        <div className="chat-content-lane flex flex-col gap-6 pt-4">
          <div className="flex justify-end">{allDesigns}</div>
          {designs.map((entry) =>
            entry.htmlRender.designRound ? (
              <div
                key={entry.id}
                ref={focus !== null && isFocused(focus, entry) ? scrollToFocus : undefined}
                className="design-round-lane min-w-0 scroll-mt-4"
              >
                <DesignRoundCard
                  round={entry.htmlRender.designRound}
                  environmentId={props.environmentId}
                  threadRef={props.threadRef}
                  canOperateThread={props.canOperateThread}
                  replyKey={props.replyKey}
                  projectId={props.projectId}
                />
              </div>
            ) : (
              <div
                key={entry.id}
                ref={focus !== null && isFocused(focus, entry) ? scrollToFocus : undefined}
                className="html-preview-lane min-w-0 scroll-mt-4"
              >
                <HtmlRenderFrame
                  environmentId={props.environmentId}
                  htmlRender={entry.htmlRender}
                  threadRef={props.threadRef}
                />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
