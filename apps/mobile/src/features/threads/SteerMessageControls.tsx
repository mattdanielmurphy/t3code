import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  CommandId,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { stripAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Toast } from "../../components/ui/Toast";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import type { ThreadFeedMessage } from "../../lib/threadActivity";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { appAtomRegistry } from "../../state/atom-registry";
import { refreshAssetUrl } from "../../state/assets";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { mergeComposerDraftContent } from "../../state/use-composer-drafts";

const noticeAtom = Atom.family((_key: string) => Atom.make<string | null>(null));

export function SteerNotice({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const atom = noticeAtom(scopedThreadKey(threadRef.environmentId, threadRef.threadId));
  const notice = useAtomValue(atom);
  return notice ? (
    <View className="absolute inset-x-3 bottom-3 z-10">
      <Toast message={notice} onDismiss={() => appAtomRegistry.set(atom, null)} />
    </View>
  ) : null;
}

export function SteerMessageControls({
  threadRef,
  message,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly message: ThreadFeedMessage;
}) {
  const gt = useGT();
  const cancel = useAtomCommand(threadEnvironment.cancelSteer, { reportFailure: false });
  const allowed = useAtomValue(
    threadEnvironment.cancelSteer.permissionAtom(threadRef.environmentId),
  );
  const [busy, setBusy] = useState(false);
  const key = scopedThreadKey(threadRef.environmentId, threadRef.threadId);
  const notify = (text: string) => appAtomRegistry.set(noticeAtom(key), text);
  const act = async (edit: boolean) => {
    if (!allowed || busy) return;
    setBusy(true);
    const attachments: DraftComposerAttachment[] = [];
    const restored =
      !edit ||
      (await (async () => {
        const { Directory, File, Paths } = await import("expo-file-system");
        const directory = new Directory(Paths.cache, "steer-restore");
        directory.create({ idempotent: true, intermediates: true });
        for (const attachment of message.attachments) {
          if (attachment.type !== "image" && attachment.type !== "file")
            throw new Error("Unsupported attachment");
          const url = await refreshAssetUrl(threadRef.environmentId, {
            _tag: "attachment",
            attachmentId: attachment.id,
          });
          if (!url) throw new Error("Attachment unavailable");
          const cached = new File(directory, uuidv4());
          await File.downloadFileAsync(url, cached);
          const fileUri = await persistComposerAttachmentFile(cached.uri, attachment.name);
          cached.delete();
          const fields = {
            id: attachment.id,
            name: attachment.name,
            sizeBytes: attachment.sizeBytes,
            fileUri,
            uploadedAttachmentId: attachment.id,
            uploadEnvironmentId: threadRef.environmentId,
          };
          if (attachment.type === "image") {
            const mimeType = PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.find(
              (type) => type === attachment.mimeType,
            );
            if (!mimeType) throw new Error("Unsupported image type");
            attachments.push({ ...fields, type: "image", mimeType, previewUri: fileUri });
          } else
            attachments.push({
              ...fields,
              type: "file",
              mimeType: attachment.mimeType,
              ...("source" in attachment && attachment.source && "_tag" in attachment.source
                ? { source: attachment.source }
                : {}),
            });
        }
        return true;
      })().catch(() => false));
    if (!restored) {
      await Promise.all(
        attachments.map((attachment) =>
          attachment.fileUri
            ? removePersistedComposerAttachmentFile(attachment.fileUri)
            : undefined,
        ),
      );
      setBusy(false);
      notify(gt("Could not restore attachments. Try again."));
      return;
    }
    const result = await cancel({
      environmentId: threadRef.environmentId,
      input: {
        type: "message.steer.cancel",
        commandId: CommandId.make(uuidv4()),
        threadId: threadRef.threadId,
        messageId: message.id,
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(result)) {
      await Promise.all(
        attachments.map((attachment) =>
          attachment.fileUri
            ? removePersistedComposerAttachmentFile(attachment.fileUri)
            : undefined,
        ),
      );
      const error = errorDisplayMessage(squashAtomCommandFailure(result));
      notify(
        error === "Already read, so it can no longer be cancelled."
          ? gt("Already read, so it can no longer be cancelled.")
          : (error ?? gt("Could not cancel steer")),
      );
      return;
    }
    if (edit) {
      await mergeComposerDraftContent(key, {
        text: stripAttachmentOnlyBootstrapPrompt(message.text),
        attachments,
        ...(message.context ? { context: message.context } : {}),
      });
    } else notify(gt("Steer cancelled"));
  };
  return allowed ? (
    <View className="flex-row justify-end gap-2 py-1">
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void act(true)}
        className="rounded-lg border border-border px-3 py-2"
      >
        <Text className="text-sm text-foreground">
          <T>Edit</T>
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void act(false)}
        className="rounded-lg border border-border px-3 py-2"
      >
        <Text className="text-sm text-foreground">
          <T>Cancel</T>
        </Text>
      </Pressable>
    </View>
  ) : null;
}
