import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { FileIcon, NotebookPenIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useAssetUrls } from "../web/src/assets/assetUrls";
import { Button, InlineButton } from "../web/src/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../web/src/components/ui/popover";
import { Toggle, ToggleGroup } from "../web/src/components/ui/toggle-group";
import { formatRelativeTimeLabel } from "../web/src/timestampFormat";
import { SlubTextArea, useTextAreaSubmit } from "./TextArea";
import {
  SETTLEMENT_OUTCOMES,
  splitSettlements,
  type SettlementOutcome,
  type ThreadSettlement,
} from "./settlement";
import { useSaveSettlement } from "./useSaveSettlement";

const OUTCOME_TONE: Record<SettlementOutcome, string> = {
  worked: "text-success-foreground",
  didnt_work: "text-destructive-foreground",
  on_hold: "text-info-foreground",
};

function useOutcomeLabel() {
  const gt = useGT();
  return (outcome: SettlementOutcome) =>
    outcome === "worked"
      ? gt("Worked")
      : outcome === "didnt_work"
        ? gt("Didn't work")
        : gt("On hold");
}

const ROW_CLASS_NAME =
  "mx-auto flex w-full min-w-0 max-w-(--chat-content-max-width) items-start gap-1.5 px-1 pb-2 text-muted-foreground text-xs [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0";

/** The images and files kept with a note: images as small previews, files as named links. */
function SettlementAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: NonNullable<ThreadSettlement["attachments"]>;
}) {
  const urls = useAssetUrls(
    props.environmentId,
    props.attachments.map((attachment) => ({
      _tag: "attachment" as const,
      attachmentId: attachment.id,
    })),
  );
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {props.attachments.map((attachment, index) => {
        const url = urls[index];
        if (attachment.type === "image") {
          return (
            <a
              key={attachment.id}
              href={url ?? undefined}
              target="_blank"
              rel="noreferrer"
              aria-label={attachment.name}
              className="block size-24 overflow-hidden rounded-md border bg-muted/40"
            >
              {url === null || url === undefined ? null : (
                <img src={url} alt={attachment.name} className="size-full object-cover" />
              )}
            </a>
          );
        }
        return (
          <a
            key={attachment.id}
            href={url ?? undefined}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-48 items-center gap-1 rounded-md border px-2 py-1 hover:text-foreground"
          >
            <FileIcon aria-hidden="true" />
            <span className="truncate">{attachment.name}</span>
          </a>
        );
      })}
    </div>
  );
}

/** A saved Settlement as a small row at the end of the thread, never sent to the agent. */
function SettlementRow(props: {
  readonly environmentId: EnvironmentId;
  readonly settlement: ThreadSettlement;
  /** Earlier settlements say when they happened; the current one sits under the Settled line. */
  readonly showTime: boolean;
  readonly action?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const outcomeLabel = useOutcomeLabel();
  const { note, outcome, attachments } = props.settlement;
  return (
    <div data-chat-settlement-row="true" className={ROW_CLASS_NAME}>
      <NotebookPenIcon aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <span className="whitespace-pre-wrap break-words">
          {props.showTime ? (
            <span>
              {gt("Settled {time}", {
                time: formatRelativeTimeLabel(props.settlement.settledAt, undefined, messages),
              })}
              {outcome !== undefined || note !== undefined ? " · " : ""}
            </span>
          ) : null}
          {outcome === undefined ? null : (
            <span className={`font-medium ${OUTCOME_TONE[outcome]}`}>{outcomeLabel(outcome)}</span>
          )}
          {outcome !== undefined && note !== undefined ? " · " : ""}
          {note}
        </span>
        {attachments === undefined || attachments.length === 0 ? null : (
          <SettlementAttachments environmentId={props.environmentId} attachments={attachments} />
        )}
      </div>
      {props.action}
    </div>
  );
}

function SettlementEditor(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initial: ThreadSettlement | undefined;
  readonly onSave: (input: {
    readonly note: string;
    readonly attachments: ThreadSettlement["attachments"];
    readonly outcome: SettlementOutcome | undefined;
  }) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const outcomeLabel = useOutcomeLabel();
  const [outcome, setOutcome] = useState<SettlementOutcome | undefined>(props.initial?.outcome);
  const [note, setNote] = useState(props.initial?.note ?? "");
  const [saving, setSaving] = useState(false);
  const attachments = props.initial?.attachments;
  const isEmpty = (text: string) =>
    text.trim() === "" && outcome === undefined && (attachments?.length ?? 0) === 0;
  const { handleRef, submit } = useTextAreaSubmit((final) => {
    if (isEmpty(final) || saving) return;
    setSaving(true);
    void props.onSave({ note: final, attachments, outcome }).finally(() => setSaving(false));
  });
  return (
    <form
      className="flex w-full flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ToggleGroup
        aria-label={gt("Outcome")}
        className="w-full *:flex-1"
        value={outcome === undefined ? [] : [outcome]}
        onValueChange={(next) => {
          const picked = SETTLEMENT_OUTCOMES.find((candidate) => candidate === next[0]);
          setOutcome(picked);
        }}
      >
        {SETTLEMENT_OUTCOMES.map((candidate) => (
          <Toggle key={candidate} value={candidate}>
            {outcomeLabel(candidate)}
          </Toggle>
        ))}
      </ToggleGroup>
      <SlubTextArea
        autoFocus
        variant="comment"
        editorTestId="settlement-note"
        ariaLabel={gt("Note")}
        placeholder={gt("Add a short note (optional)")}
        environmentId={props.environmentId}
        ownerKey={JSON.stringify(["settlement", props.environmentId, props.threadId])}
        predictionHistory={() => ""}
        value={note}
        disabled={saving}
        onChange={setNote}
        handleRef={handleRef}
        enter="modifier"
        onSubmit={submit}
        onCancel={props.onCancel}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
          {gt("Cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={isEmpty(note) || saving}>
          {saving ? gt("Saving...") : gt("Save")}
        </Button>
      </div>
    </form>
  );
}

/** The link that opens the note and outcome editor; saving settles the thread again with them. */
export function SettlementEditorButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly label: string;
  readonly initial: ThreadSettlement | undefined;
}) {
  const [open, setOpen] = useState(false);
  const save = useSaveSettlement(props.environmentId, props.threadId);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<InlineButton />}>{props.label}</PopoverTrigger>
      <PopoverPopup width="md" align="start">
        <SettlementEditor
          environmentId={props.environmentId}
          threadId={props.threadId}
          initial={props.initial}
          onCancel={() => setOpen(false)}
          onSave={async (input) => {
            if (await save(input)) setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

/** Add note, shown on the Settled line while the settle has no Settlement yet. */
export function SettlementAddNote(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  return (
    <>
      <span aria-hidden="true">·</span>
      <SettlementEditorButton
        environmentId={props.environmentId}
        threadId={props.threadId}
        label={gt("Add note")}
        initial={undefined}
      />
    </>
  );
}

/**
 * The thread's Settlements at the end of the timeline: earlier ones as history, then the Settled
 * line, then the current one with a way to edit it.
 */
export function ThreadSettlementLines(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly settlements: ReadonlyArray<ThreadSettlement> | undefined;
  readonly settled: boolean;
  readonly settledAt: string | null;
  readonly canEdit: boolean;
  readonly statusLine: ReactNode;
}) {
  const gt = useGT();
  const { current, history } = splitSettlements(props.settlements, {
    settled: props.settled,
    settledAt: props.settledAt,
  });
  return (
    <>
      {history.map((settlement) => (
        <SettlementRow
          key={settlement.settledAt}
          environmentId={props.environmentId}
          settlement={settlement}
          showTime
        />
      ))}
      {props.statusLine}
      {current === undefined ? null : (
        <SettlementRow
          environmentId={props.environmentId}
          settlement={current}
          showTime={false}
          action={
            props.canEdit ? (
              <SettlementEditorButton
                environmentId={props.environmentId}
                threadId={props.threadId}
                label={gt("Edit note")}
                initial={current}
              />
            ) : null
          }
        />
      )}
    </>
  );
}
