import { useSyncExternalStore } from "react";
import { AppState, Platform, View } from "react-native";
import { useGT } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { appAtomRegistry } from "../state/atom-registry";
import { serverEnvironment } from "../state/server";
import { environmentCatalog } from "../connection/catalog";
import { environmentSession } from "../state/session";
import { assetEnvironment } from "../state/assets";
import {
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  ensureComposerDraftsLoaded,
  updateComposerDrafts,
  markComposerDraftReset,
  getComposerDraftSnapshot,
  clearComposerDraftContent,
  type ComposerDraft,
} from "../state/use-composer-drafts";
import { uploadComposerAttachmentShared } from "../state/composer-attachment-uploads";
import { writeFileAtomically } from "../lib/atomic-file";
import { Toast } from "../components/ui/Toast";
import {
  TaskDraftBridge,
  withUploadedTaskDraftAttachments,
  type TaskDraftSyncState,
  type LocalTaskDraft,
} from "../../../slub/taskDraftBridge.ts";
import {
  taskDraftCommands,
  taskDraftRequests,
  installTaskDraftTransport,
} from "../../../slub/taskDraftTransport.ts";
import {
  showDraftNotice,
  draftNoticeSnapshot,
  subscribeDraftNotice,
  clearDraftNotice,
} from "../../../slub/taskDraftNotice.ts";
import type { TaskDraftContent } from "../../../slub/taskDraftContract.ts";
import { setDraftCopyDevice } from "../../../slub/taskDraftLabels.ts";
import { contextForSyncedDraft, textForDraftSync } from "./draftAttachments";

let bridge: TaskDraftBridge | null = null;
const key = (id: string) => `new-task:${id}`;
function snapshot() {
  const drafts = new Map<string, LocalTaskDraft>();
  for (const [draftKey, draft] of Object.entries(appAtomRegistry.get(composerDraftsAtom))) {
    if (!draftKey.startsWith("new-task:") || !draft.project) continue;
    const id = draftKey.slice("new-task:".length);
    const content: TaskDraftContent = {
      projectId: draft.project.projectId,
      text: textForDraftSync(draft.text, draft.context),
      attachments: draft.attachments.map((file) => {
        const metadata = {
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        };
        return file.type === "image"
          ? { ...metadata, type: "image" }
          : { ...metadata, type: "file", ...(file.source ? { source: file.source } : {}) };
      }),
      modelSelection: draft.modelSelection ?? null,
      runtimeMode: draft.runtimeMode ?? null,
      interactionMode: draft.interactionMode ?? null,
      workspace: {
        mode: draft.workspaceSelection?.mode ?? "local",
        branch: draft.workspaceSelection?.branch ?? null,
        worktreePath: draft.workspaceSelection?.worktreePath ?? null,
        startFromOrigin: draft.workspaceSelection?.startFromOrigin ?? false,
        ...(draft.workspaceSelection?.repositories
          ? { repositories: draft.workspaceSelection.repositories }
          : {}),
      },
    };
    drafts.set(id, {
      id,
      environmentId: draft.project.environmentId,
      signature: JSON.stringify(content),
      content,
    });
  }
  return drafts;
}

async function start() {
  const directory = new Directory(Paths.document, "composer-drafts");
  directory.create({ intermediates: true, idempotent: true });
  const file = new File(directory, "slub-sync.json");
  let state: TaskDraftSyncState | null = null;
  try {
    if (file.exists) state = JSON.parse(await file.text()) as TaskDraftSyncState;
  } catch {}
  state ??= { deviceId: Crypto.randomUUID(), entries: {} };
  const commands = taskDraftCommands(serverEnvironment);
  const sync = new TaskDraftBridge(state, {
    device: Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android",
    uuid: () => Crypto.randomUUID(),
    snapshot,
    persist: (value) => writeFileAtomically(file, JSON.stringify(value)),
    ...taskDraftRequests(appAtomRegistry, commands),
    prepare: async (local) => {
      const draft = getComposerDraftSnapshot(key(local.id));
      const attachments = await Promise.all(
        local.content.attachments.map(async (attachment) => {
          const source = draft.attachments.find((item) => item.id === attachment.id);
          if (!source) throw new Error("Draft attachment unavailable");
          const uploadedId = await Effect.runPromise(
            uploadComposerAttachmentShared(local.environmentId as EnvironmentId, source),
          );
          return { ...attachment, id: uploadedId };
        }),
      );
      return withUploadedTaskDraftAttachments(local.content, attachments);
    },
    apply: async (remote, rawEnvironmentId, guard) => {
      const environmentId = rawEnvironmentId as EnvironmentId;
      const attachments: Array<ComposerDraft["attachments"][number]> = [];
      const downloads = new Directory(directory, "synced-attachments");
      downloads.create({ intermediates: true, idempotent: true });
      for (const attachment of remote.content.attachments) {
        const destination = new File(downloads, attachment.id);
        if (!destination.exists) {
          const asset = await Effect.runPromise(
            AtomRegistry.getResult(
              appAtomRegistry,
              assetEnvironment.createUrl({
                environmentId,
                input: { resource: { _tag: "attachment", attachmentId: attachment.id } },
              }),
              { suspendOnWaiting: true },
            ),
          );
          const connection = Option.getOrNull(
            appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
          );
          if (!connection) throw new Error("Disconnected");
          const url = resolveAssetUrl(connection.httpBaseUrl, asset.relativeUrl);
          if (!url) throw new Error("Draft attachment unavailable");
          await File.downloadFileAsync(url, destination);
        }
        const uploaded = {
          uploadedAttachmentId: attachment.id,
          uploadEnvironmentId: environmentId,
          fileUri: destination.uri,
        };
        attachments.push(
          attachment.type === "image"
            ? { ...attachment, ...uploaded, previewUri: destination.uri }
            : { ...attachment, ...uploaded },
        );
      }
      if (!guard()) return false;
      setDraftCopyDevice(remote.id, remote.copiedFrom ? remote.device : null);
      const draftKey = key(remote.id);
      const content = remote.content;
      updateComposerDrafts((current) => ({
        ...current,
        [draftKey]: {
          ...current[draftKey],
          text: content.text,
          attachments,
          context: contextForSyncedDraft(content.text, attachments, current[draftKey]?.context),
          ...(content.modelSelection ? { modelSelection: content.modelSelection } : {}),
          ...(content.runtimeMode ? { runtimeMode: content.runtimeMode } : {}),
          ...(content.interactionMode ? { interactionMode: content.interactionMode } : {}),
          workspaceSelection: { ...content.workspace },
          project: {
            environmentId,
            projectId: ProjectId.make(content.projectId),
            createdAt: remote.createdAt,
          },
        },
      }));
      markComposerDraftReset(draftKey);
      return true;
    },
    remove: (id) => {
      updateComposerDrafts((current) => {
        const next = { ...current };
        delete next[key(id)];
        return next;
      });
      markComposerDraftReset(key(id));
    },
    cleared: (draft, undo) => {
      if (draft.deletion === "discarded") showDraftNotice({ actor: draft.clearedByTitle, undo });
    },
  });
  bridge = sync;
  sync.localChanged();
  const stopDrafts = appAtomRegistry.subscribe(composerDraftsAtom, () => sync.localChanged());
  const stopTransport = installTaskDraftTransport({
    registry: appAtomRegistry,
    catalog: environmentCatalog.catalogValueAtom,
    session: environmentSession.sessionStateAtom,
    commands,
    bridge: sync,
  });
  const background = AppState.addEventListener("change", (status) => {
    if (status !== "active") void sync.flush();
  });
  return () => {
    stopDrafts();
    stopTransport();
    background.remove();
    sync.dispose();
    if (bridge === sync) bridge = null;
  };
}

export function installMobileTaskDraftSync() {
  let stopped = false;
  let starting = false;
  let dispose: (() => void) | undefined;
  ensureComposerDraftsLoaded();
  const stop = appAtomRegistry.subscribe(
    composerDraftsLoadedAtom,
    (loaded) => {
      if (!loaded || starting) return;
      starting = true;
      void start()
        .then((cleanup) => {
          if (stopped) cleanup();
          else dispose = cleanup;
        })
        .catch(() => {
          starting = false;
        });
    },
    { immediate: true },
  );
  return () => {
    stopped = true;
    stop();
    dispose?.();
  };
}

export const flushMobileTaskDraftSync = () => bridge?.flush();
export function markMobileTaskDraftSent(draftKey: string, threadId: string) {
  if (draftKey.startsWith("new-task:")) bridge?.markSent(draftKey.slice(9), threadId);
}
export async function discardMobileTaskDraft(draftKey: string) {
  const previous = getComposerDraftSnapshot(draftKey);
  await bridge?.flush();
  clearComposerDraftContent(draftKey, {
    clearModelSelection: true,
    clearWorkspaceSelection: true,
    deferAttachmentCleanup: true,
  });
  showDraftNotice({
    actor: null,
    undo: async () => {
      await bridge?.flush();
      updateComposerDrafts((current) => ({ ...current, [draftKey]: previous }));
    },
  });
}

export function TaskDraftSyncNotice() {
  const notice = useSyncExternalStore(subscribeDraftNotice, draftNoticeSnapshot, () => null);
  const gt = useGT();
  const insets = useSafeAreaInsets();
  if (!notice) return null;
  // Both edges set: a right-only toast shrink-wraps and its flexible message collapses to nothing.
  // The lift keeps it clear of a thread's composer.
  return (
    <View
      className="absolute left-3 right-3"
      style={{ bottom: insets.bottom + 72 }}
      pointerEvents="box-none"
    >
      <Toast
        singleLine
        message={
          notice.actor ? gt("Cleared by {title}", { title: notice.actor }) : gt("Draft discarded")
        }
        action={{
          label: gt("Undo", { $context: "verb, restores a discarded draft" }),
          onPress: () => {
            void notice.undo().then(clearDraftNotice);
          },
        }}
        onDismiss={clearDraftNotice}
      />
    </View>
  );
}
