import type { ChatAttachment, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { msg, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Spinner } from "../web/src/components/ui/spinner";
import { Kbd } from "../web/src/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import { useStableCallback } from "../web/src/hooks/useStableCallback";
import { shortcutLabelForCommand } from "../web/src/keybindings";
import { registerCommands } from "../web/src/shortcuts/dispatcher";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../web/src/state/server";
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

/**
 * Grows out of Send's left side in the composer, only while something is typed: settles the thread and keeps what
 * is typed as its Settlement note instead of sending it as a message. It is never disabled: open reply-box questions
 * stay unanswered on the settled thread, and a save in flight only ignores repeat clicks.
 */
export function SettleWithNoteButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly text: string;
  /** The draft's images and files; kept with the note when the server takes uploads. */
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
  readonly usesAttachmentUploads: boolean;
  readonly draftTarget: ComposerThreadTarget;
  readonly onSettled: () => void;
}) {
  const gt = useGT();
  const save = useSaveSettlement(props.environmentId, props.threadId);
  const [saving, setSaving] = useState(false);
  const keybindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  const note = props.text.trim();
  const kept = props.usesAttachmentUploads ? props.attachments : [];
  const empty = note === "" && kept.length === 0;
  const unavailable = empty || saving;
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
  // Settle's own shortcut keeps the typed text as the note; with nothing typed, plain Settle runs.
  useEffect(
    () =>
      registerCommands(
        {
          "thread.settle": (event) => {
            if (empty) return false;
            event.preventDefault();
            event.stopPropagation();
            void submit();
          },
        },
        {
          capture: true,
          when: (event) =>
            event.target instanceof Element &&
            event.target.closest("[data-chat-composer-form]") !== null,
        },
      ),
    [empty, submit],
  );
  const shortcut = shortcutLabelForCommand(keybindings, "thread.settle", {
    context: { terminalFocus: false },
  });
  if (empty) return null;
  const label = gt("Settle and save this as a note");
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <button
          type="button"
          className={finishSegmentClassName("start")}
          aria-label={label}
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
          {gt("Mark done and keep this as a note without sending it")}
          {shortcut ? <Kbd>{shortcut}</Kbd> : null}
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
