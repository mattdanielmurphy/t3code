import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { randomUUID } from "../../lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { CommandId, type ScopedThreadRef } from "@t3tools/contracts";
import { stripAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { resolveComposerDraftKey, useComposerDraftStore } from "../../composerDraftStore";
import {
  asKnownContextRecord,
  previewAnnotationFromRecord,
  reviewCommentFromRecord,
  terminalContextDraftFromRecord,
} from "../../lib/composerContextRecords";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { type ChatMessage, isImageAttachment, isFileAttachment } from "../../types";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";

export function SteerReadBadge() {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      label={gt("The agent read this")}
      render={
        <span className="absolute -bottom-2 -start-2 z-10 rounded-full border border-border bg-background px-1.5 py-0.5 text-sm shadow-sm" />
      }
    >
      <span role="img" aria-label={gt("The agent read this")}>
        👍
      </span>
    </SharedTooltipTrigger>
  );
}

export function SteerMessageControls({
  threadRef,
  message,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly message: ChatMessage;
}) {
  const gt = useGT();
  const cancel = useAtomCommand(threadEnvironment.cancelSteer, { reportFailure: false });
  const allowed = useAtomValue(
    threadEnvironment.cancelSteer.permissionAtom(threadRef.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const images = (message.attachments ?? []).filter(isImageAttachment);
  const imageUrls = useAssetUrls(
    threadRef.environmentId,
    images.map((image) => ({
      _tag: "attachment" as const,
      attachmentId: image.id,
    })),
  );
  const act = async (edit: boolean) => {
    if (busy || !allowed) return;
    setBusy(true);
    // Download images before withdrawing the only visible copy of the message.
    const restoredImages = edit
      ? await Promise.all(
          images.map(async (image, index) => {
            const url = imageUrls[index];
            if (!url) throw new Error(gt("Could not restore the attached image. Try again."));
            const response = await fetch(url);
            if (!response.ok)
              throw new Error(gt("Could not restore the attached image. Try again."));
            const blob = await response.blob();
            return {
              ...image,
              file: new File([blob], image.name, { type: image.mimeType }),
              previewUrl: URL.createObjectURL(blob),
            };
          }),
        ).catch(() => null)
      : [];
    if (restoredImages === null) {
      setBusy(false);
      toastManager.add({
        type: "error",
        title: gt("Could not restore the attached image. Try again."),
      });
      return;
    }
    const result = await cancel({
      environmentId: threadRef.environmentId,
      input: {
        type: "message.steer.cancel",
        commandId: CommandId.make(randomUUID()),
        threadId: threadRef.threadId,
        messageId: message.id,
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(result)) {
      for (const image of restoredImages) URL.revokeObjectURL(image.previewUrl);
      const error = errorDisplayMessage(squashAtomCommandFailure(result));
      toastManager.add({
        type: "error",
        title:
          error === "Already read, so it can no longer be cancelled."
            ? gt("Already read, so it can no longer be cancelled.")
            : gt("Could not cancel steer"),
        ...(error ? { description: error } : {}),
      });
      return;
    }
    if (edit) {
      const store = useComposerDraftStore.getState();
      const key = resolveComposerDraftKey(store, threadRef);
      const draft = key ? store.draftsByThreadKey[key] : undefined;
      const text = stripAttachmentOnlyBootstrapPrompt(message.text);
      store.setPrompt(threadRef, [draft?.prompt, text].filter(Boolean).join("\n\n"));
      store.addImages(threadRef, restoredImages);
      store.addFiles(
        threadRef,
        (message.attachments ?? []).filter(isFileAttachment).map((file) => ({
          ...file,
          file: null,
          uploadedAttachmentId: file.id,
          uploadEnvironmentId: threadRef.environmentId,
        })),
        { appendReference: false },
      );
      const records = (message.context?.records ?? []).flatMap((record) => {
        const known = asKnownContextRecord(record);
        return known ? [known] : [];
      });
      store.setThreadContexts(threadRef, [
        ...(draft?.threadContexts ?? []),
        ...records.filter((r) => r.kind === "thread"),
      ]);
      store.setEnvironmentContexts(threadRef, [
        ...(draft?.environmentContexts ?? []),
        ...records.filter((r) => r.kind === "environment"),
      ]);
      store.setTerminalContexts(threadRef, [
        ...(draft?.terminalContexts ?? []),
        ...records
          .filter((r) => r.kind === "terminal")
          .map((r) => terminalContextDraftFromRecord(r, threadRef.threadId)),
      ]);
      store.setReviewComments(threadRef, [
        ...(draft?.reviewComments ?? []),
        ...records.filter((r) => r.kind === "review-comment").map(reviewCommentFromRecord),
      ]);
      store.setPreviewAnnotations(threadRef, [
        ...(draft?.previewAnnotations ?? []),
        ...records.filter((r) => r.kind === "preview-annotation").map(previewAnnotationFromRecord),
      ]);
      const reply = records.find((r) => r.kind === "response");
      if (reply) store.setReplyTo(threadRef, reply);
    } else toastManager.add({ type: "success", title: gt("Steer cancelled") });
  };
  return allowed ? (
    <div className="flex items-center justify-end gap-1">
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(true)}>
        <T>Edit</T>
      </Button>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void act(false)}>
        <T>Cancel</T>
      </Button>
    </div>
  ) : null;
}
