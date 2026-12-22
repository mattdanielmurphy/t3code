import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T } from "gt-react";
import { PaletteIcon } from "lucide-react";
import type { TimelineEntry } from "../../session-logic";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { DesignRoundCard } from "./DesignRoundCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";

type HtmlRenderEntry = Extract<TimelineEntry, { kind: "html-render" }>;

/** The thread's designs, newest first: design rounds, then plain previews. */
export function designBoardEntries(entries: ReadonlyArray<TimelineEntry>) {
  const renders = entries.filter((entry): entry is HtmlRenderEntry => entry.kind === "html-render");
  const newestFirst = renders.toReversed();
  return [
    ...newestFirst.filter((entry) => entry.htmlRender.designRound),
    ...newestFirst.filter((entry) => !entry.htmlRender.designRound),
  ];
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
  const designs = designBoardEntries(props.entries);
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
          <Button variant="outline" size="sm" onClick={props.onShowCode}>
            <T>Back to Code</T>
          </Button>
        </Empty>
      ) : (
        <div className="chat-content-lane flex flex-col gap-6 pt-4">
          {designs.map((entry) =>
            entry.htmlRender.designRound ? (
              <div key={entry.id} className="design-round-lane min-w-0">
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
              <div key={entry.id} className="html-preview-lane min-w-0">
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
