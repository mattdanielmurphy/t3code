import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../web/src/components/ui/button";
import { Spinner } from "../web/src/components/ui/spinner";
import { Kbd } from "../web/src/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import { useStableCallback } from "../web/src/hooks/useStableCallback";
import { isMacPlatform } from "../web/src/lib/utils";
import { SETTLEMENT_NOTE_MAX_LENGTH } from "./settlement";
import { useSaveSettlement } from "./useSaveSettlement";

/** Mod+Alt+S, matched on the physical key because Alt changes the character on a Mac. */
export function isSettleWithNoteShortcut(
  event: Pick<KeyboardEvent, "altKey" | "code" | "ctrlKey" | "metaKey" | "shiftKey">,
  mac: boolean,
) {
  return (
    event.code === "KeyS" &&
    event.altKey &&
    !event.shiftKey &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
  );
}

/**
 * Next to Send in the composer, only while something is typed: settles the thread and keeps what
 * is typed as its Settlement note instead of sending it as a message.
 */
export function SettleWithNoteButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly text: string;
  readonly disabled: boolean;
  readonly onSettled: () => void;
}) {
  const gt = useGT();
  const save = useSaveSettlement(props.environmentId, props.threadId);
  const [saving, setSaving] = useState(false);
  const mac = isMacPlatform(navigator.platform);
  const note = props.text.trim();
  const tooLong = note.length > SETTLEMENT_NOTE_MAX_LENGTH;
  const unavailable = props.disabled || note === "" || tooLong || saving;
  const submit = useStableCallback(async () => {
    if (unavailable) return;
    setSaving(true);
    const saved = await save({ note });
    setSaving(false);
    if (saved) props.onSettled();
  });
  // A document key listener is the only way to catch the shortcut while the composer editor has focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSettleWithNoteShortcut(event, mac)) return;
      if (!(event.target instanceof Element)) return;
      if (event.target.closest("[data-chat-composer-form]") === null) return;
      event.preventDefault();
      void submit();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mac, submit]);
  const shortcut = mac ? "⌘⌥S" : "Ctrl+Alt+S";
  if (note === "") return null;
  const label = tooLong
    ? gt("A note can be up to {max} characters", { max: SETTLEMENT_NOTE_MAX_LENGTH })
    : gt("Settle and save this as a note");
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={label}
          aria-disabled={unavailable}
          aria-busy={saving || undefined}
          onClick={() => void submit()}
        >
          {saving ? <Spinner size="sm" /> : <CheckIcon aria-hidden="true" />}
          {gt("Settle")}
        </Button>
      </TooltipTrigger>
      <TooltipPopup>
        <span className="flex items-center gap-2">
          {label}
          <Kbd>{shortcut}</Kbd>
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
