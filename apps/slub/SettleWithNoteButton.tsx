import type { ChatAttachment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { msg, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Spinner } from "../web/src/components/ui/spinner";
import { Kbd } from "../web/src/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import { useStableCallback } from "../web/src/hooks/useStableCallback";
import { isMacPlatform } from "../web/src/lib/utils";
import { prepareTurnAttachments } from "../web/src/components/chat/chatViewSend";
import { toastManager } from "../web/src/components/ui/toast";
import {
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
} from "../web/src/composerDraftStore";
import { releaseDraftAttachments } from "../web/src/lib/attachmentUploadQueue";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { m } from "../web/src/i18n/messages";
import { useSaveSettlement } from "./useSaveSettlement";
import { finishSegmentClassName, finishSegmentLabelClassName } from "./ComposerFinishPill";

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
 * Grows out of Send's left side in the composer, only while something is typed: settles the thread and keeps what
 * is typed as its Settlement note instead of sending it as a message.
 */
export function SettleWithNoteButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly text: string;
  /** The draft's images and files; kept with the note when the server takes uploads. */
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
  readonly usesAttachmentUploads: boolean;
  readonly draftTarget: ComposerThreadTarget;
  readonly disabled: boolean;
  readonly onSettled: () => void;
}) {
  const gt = useGT();
  const save = useSaveSettlement(props.environmentId, props.threadId);
  const [saving, setSaving] = useState(false);
  const mac = isMacPlatform(navigator.platform);
  const note = props.text.trim();
  const kept = props.usesAttachmentUploads ? props.attachments : [];
  const empty = note === "" && kept.length === 0;
  const unavailable = props.disabled || empty || saving;
  const clearComposerPromptAndImages = useComposerDraftStore(
    (store) => store.clearComposerPromptAndImages,
  );
  const submit = useStableCallback(async () => {
    if (unavailable) return;
    setSaving(true);
    try {
      const prepared =
        kept.length === 0
          ? []
          : await prepareTurnAttachments({
              environmentId: props.environmentId,
              attachments: kept,
              usesAttachmentUploads: true,
              draftTarget: props.draftTarget,
            });
      const attachments = prepared.filter(
        (attachment): attachment is ChatAttachment => !("dataUrl" in attachment),
      );
      const saved = await save({ note, attachments });
      if (!saved) return;
      if (kept.length > 0) {
        releaseDraftAttachments(kept);
        clearComposerPromptAndImages(props.draftTarget);
      }
      props.onSettled();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: m(msg("Failed to save settlement")),
        description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
      });
    } finally {
      setSaving(false);
    }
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
  if (empty) return null;
  const label = gt("Settle and save this as a note");
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <button
          type="button"
          className={finishSegmentClassName("start")}
          aria-label={label}
          aria-disabled={unavailable}
          aria-busy={saving || undefined}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => void submit()}
        >
          {saving ? <Spinner size="sm" /> : <CheckIcon aria-hidden="true" />}
          <span className={finishSegmentLabelClassName}>{gt("Settle")}</span>
        </button>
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
