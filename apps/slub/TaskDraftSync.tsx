import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
// @effect-diagnostics cryptoRandomUUID:off -- This client boundary creates durable installation and operation identifiers.
import { AtomRegistry } from "effect/reactivity";
import * as Effect from "effect/Effect";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import {
  DraftId,
  useComposerDraftStore,
  type ComposerImageAttachment,
  type ComposerFileAttachment,
  type PersistedComposerImageAttachment,
} from "../web/src/composerDraftStore";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import { environmentSession, readPreparedConnection } from "../web/src/state/session";
import { environmentCatalog } from "../web/src/connection/catalog";
import { assetEnvironment } from "../web/src/state/assets";
import {
  startAttachmentUpload,
  awaitAttachmentUploads,
  getUploadedAttachments,
  useAttachmentUploadStore,
} from "../web/src/lib/attachmentUploadQueue";
import {
  TaskDraftBridge,
  type LocalTaskDraft,
  type TaskDraftSyncState,
  withUploadedTaskDraftAttachments,
} from "./taskDraftBridge.ts";
import {
  taskDraftCommands,
  taskDraftRequests,
  installTaskDraftTransport,
} from "./taskDraftTransport.ts";
import {
  showDraftNotice,
  subscribeDraftNotice,
  draftNoticeSnapshot,
  clearDraftNotice,
} from "./taskDraftNotice.ts";
import type { TaskDraftContent } from "./taskDraftContract.ts";
import { Button } from "../web/src/components/ui/button";
import { setDraftCopyDevice } from "./taskDraftLabels.ts";

const STORAGE_KEY = "slub:task-draft-sync:v1";

function snapshot(): ReadonlyMap<string, LocalTaskDraft> {
  const state = useComposerDraftStore.getState();
  const drafts = new Map<string, LocalTaskDraft>();
  for (const [id, session] of Object.entries(state.draftThreadsByThreadKey)) {
    if (session.promotedTo) continue;
    const local = state.draftsByThreadKey[id];
    const attachments: Array<TaskDraftContent["attachments"][number]> = [
      ...(local?.images ?? []),
      ...(local?.files ?? []),
    ].map((file) => {
      const metadata = {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
      };
      return file.type === "image"
        ? { ...metadata, type: "image", ...(file.source ? { source: file.source } : {}) }
        : { ...metadata, type: "file", ...(file.source ? { source: file.source } : {}) };
    });
    for (const image of local?.persistedAttachments ?? [])
      if (!attachments.some((item) => item.id === image.id))
        attachments.push({
          type: "image",
          id: image.id,
          name: image.name,
          mimeType: image.mimeType,
          sizeBytes: image.sizeBytes,
        });
    const content: TaskDraftContent = {
      projectId: session.projectId,
      text: local?.prompt ?? "",
      attachments,
      modelSelection: local?.activeProvider
        ? (local.modelSelectionByProvider[local.activeProvider] ?? null)
        : null,
      runtimeMode: local?.runtimeMode ?? session.runtimeMode,
      interactionMode: local?.interactionMode ?? session.interactionMode,
      workspace: {
        mode: session.envMode,
        branch: session.branch,
        worktreePath: session.worktreePath,
        startFromOrigin: session.startFromOrigin,
        ...(session.worktreeRepositories ? { repositories: session.worktreeRepositories } : {}),
      },
    };
    drafts.set(id, {
      id,
      environmentId: session.environmentId,
      content,
      signature: JSON.stringify(content),
    });
  }
  return drafts;
}

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

async function assetUrl(environmentId: EnvironmentId, id: string) {
  const result = await Effect.runPromise(
    AtomRegistry.getResult(
      appAtomRegistry,
      assetEnvironment.createUrl({
        environmentId,
        input: { resource: { _tag: "attachment", attachmentId: id } },
      }),
      { suspendOnWaiting: true },
    ),
  );
  const connection = readPreparedConnection(environmentId);
  if (!connection) throw new Error("Disconnected");
  const url = resolveAssetUrl(connection.httpBaseUrl, result.relativeUrl);
  if (!url) throw new Error("Attachment unavailable");
  return url;
}

function install(router: ReturnType<typeof useRouter>) {
  let state: TaskDraftSyncState;
  try {
    state = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as TaskDraftSyncState;
  } catch {
    state = { deviceId: crypto.randomUUID(), entries: {} };
  }
  if (!state?.deviceId || !state.entries) state = { deviceId: crypto.randomUUID(), entries: {} };
  const commands = taskDraftCommands(serverEnvironment);
  const bridge = new TaskDraftBridge(state, {
    device: /iPhone/.test(navigator.userAgent)
      ? "iPhone"
      : /iPad/.test(navigator.userAgent)
        ? "iPad"
        : /Android/.test(navigator.userAgent)
          ? "Android"
          : /Mac/.test(navigator.userAgent)
            ? "Mac"
            : "Web",
    snapshot,
    isPromoting: (id) =>
      useComposerDraftStore.getState().getDraftSession(DraftId.make(id))?.promotedTo != null,
    uuid: () => crypto.randomUUID(),
    persist: async (value) => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    },
    ...taskDraftRequests(appAtomRegistry, commands),
    prepare: async (local) => {
      const environmentId = local.environmentId as EnvironmentId;
      const draft = useComposerDraftStore.getState().draftsByThreadKey[local.id];
      const images = [...(draft?.images ?? [])];
      for (const saved of draft?.persistedAttachments ?? [])
        if (!images.some((image) => image.id === saved.id)) {
          const response = await fetch(saved.dataUrl);
          const blob = await response.blob();
          images.push({
            type: "image",
            id: saved.id,
            name: saved.name,
            mimeType: saved.mimeType,
            sizeBytes: saved.sizeBytes,
            previewUrl: saved.dataUrl,
            file: new File([blob], saved.name, { type: saved.mimeType }),
          });
        }
      const filesById = new Map(
        [...images, ...(draft?.files ?? [])].map((file) => [file.id, file]),
      );
      const files = local.content.attachments.map(({ id }) => {
        const file = filesById.get(id);
        if (!file) throw new Error("Draft attachment unavailable");
        return file;
      });
      for (const image of files)
        startAttachmentUpload({ environmentId, image, draftTarget: DraftId.make(local.id) });
      await awaitAttachmentUploads(files.map((file) => file.id));
      const attachments = getUploadedAttachments({ environmentId, images: files });
      if (attachments === null) throw new Error("Attachments still uploading");
      return withUploadedTaskDraftAttachments(
        local.content,
        attachments.filter(
          (attachment): attachment is TaskDraftContent["attachments"][number] =>
            attachment.type === "image" || attachment.type === "file",
        ),
      );
    },
    apply: async (remote, rawEnvironmentId, guard) => {
      const environmentId = rawEnvironmentId as EnvironmentId;
      const images: ComposerImageAttachment[] = [];
      const files: ComposerFileAttachment[] = [];
      const persisted: PersistedComposerImageAttachment[] = [];
      for (const attachment of remote.content.attachments) {
        const url = await assetUrl(environmentId, attachment.id);
        if (attachment.type === "image") {
          const response = await fetch(url);
          if (!response.ok) throw new Error("Attachment unavailable");
          const blob = await response.blob();
          const dataUrl = await asDataUrl(blob);
          images.push({
            ...attachment,
            file: new File([blob], attachment.name, { type: attachment.mimeType }),
            previewUrl: dataUrl,
          });
          persisted.push({
            id: attachment.id,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            dataUrl,
          });
        } else
          files.push({
            ...attachment,
            file: null,
            uploadedAttachmentId: attachment.id,
            uploadEnvironmentId: environmentId,
          });
      }
      if (!guard()) return false;
      setDraftCopyDevice(remote.id, remote.copiedFrom ? remote.device : null);
      const store = useComposerDraftStore.getState();
      const id = DraftId.make(remote.id);
      const content = remote.content;
      store.setProjectDraftThreadId(
        scopeProjectRef(environmentId, ProjectId.make(content.projectId)),
        id,
        {
          createdAt: remote.createdAt,
          envMode: content.workspace.mode,
          branch: content.workspace.branch,
          worktreePath: content.workspace.worktreePath,
          startFromOrigin: content.workspace.startFromOrigin,
          workspaceExplicit: true,
          ...(content.runtimeMode ? { runtimeMode: content.runtimeMode } : {}),
          ...(content.interactionMode ? { interactionMode: content.interactionMode } : {}),
        },
      );
      const previous = useComposerDraftStore.getState().draftsByThreadKey[id];
      useComposerDraftStore.setState((current) => ({
        draftsByThreadKey: {
          ...current.draftsByThreadKey,
          [id]: {
            terminalContexts: [],
            previewAnnotations: [],
            reviewComments: [],
            threadContexts: [],
            environmentContexts: [],
            replyTo: null,
            ...previous,
            prompt: content.text,
            images,
            files,
            persistedAttachments: persisted,
            nonPersistedImageIds: [],
            activeProvider: content.modelSelection?.instanceId ?? null,
            modelSelectionByProvider: content.modelSelection
              ? { [content.modelSelection.instanceId]: content.modelSelection }
              : {},
            runtimeMode: content.runtimeMode,
            interactionMode: content.interactionMode,
          },
        },
        draftThreadsByThreadKey: {
          ...current.draftThreadsByThreadKey,
          [id]: {
            ...current.draftThreadsByThreadKey[id]!,
            ...(content.workspace.repositories
              ? { worktreeRepositories: content.workspace.repositories }
              : {}),
          },
        },
      }));
      useAttachmentUploadStore.setState((current) => ({
        uploadsByImageId: {
          ...current.uploadsByImageId,
          ...Object.fromEntries(
            remote.content.attachments.map((attachment) => [
              attachment.id,
              { status: "ready" as const, environmentId, attachmentId: attachment.id },
            ]),
          ),
        },
      }));
      return true;
    },
    remove: (id) => useComposerDraftStore.getState().clearDraftThread(DraftId.make(id)),
    cleared: (draft, undo) => {
      if (draft.deletion === "discarded") showDraftNotice({ actor: draft.clearedByTitle, undo });
    },
  });
  bridge.localChanged();
  const stopStore = useComposerDraftStore.subscribe((state) => {
    // The redirect is recorded only when the thread owns the send and can replace the draft.
    for (const [id, ref] of Object.entries(state.promotedDraftRedirects))
      bridge.markSent(id, ref.threadId);
    bridge.localChanged();
  });
  const stopTransport = installTaskDraftTransport({
    registry: appAtomRegistry,
    catalog: environmentCatalog.catalogValueAtom,
    session: environmentSession.sessionStateAtom,
    commands,
    bridge,
  });
  const flush = () => {
    void bridge.flush();
  };
  const stopNavigation = router.subscribe("onBeforeNavigate", flush);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      bridge.mergeTabState(JSON.parse(event.newValue) as TaskDraftSyncState);
    } catch {}
  };
  window.addEventListener("pagehide", flush);
  window.addEventListener("blur", flush);
  document.addEventListener("visibilitychange", flush);
  window.addEventListener("storage", onStorage);
  return () => {
    stopStore();
    stopTransport();
    stopNavigation();
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("blur", flush);
    document.removeEventListener("visibilitychange", flush);
    window.removeEventListener("storage", onStorage);
    bridge.dispose();
  };
}

export function TaskDraftSync() {
  const router = useRouter();
  useEffect(() => install(router), [router]);
  const notice = useSyncExternalStore(subscribeDraftNotice, draftNoticeSnapshot, () => null);
  const gt = useGT();
  if (!notice) return null;
  return (
    <aside
      className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-xs text-muted-foreground shadow-sm"
      role="status"
    >
      <span>
        {notice.actor ? gt("Cleared by {title}", { title: notice.actor }) : gt("Draft discarded")}
      </span>
      <Button
        variant="link"
        size="sm"
        onClick={() => {
          void notice.undo().then(clearDraftNotice);
        }}
      >
        {gt("Undo", { $context: "verb, restores a discarded draft" })}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={gt("Dismiss", { $context: "verb, dismisses a notice" })}
        onClick={clearDraftNotice}
      >
        ×
      </Button>
    </aside>
  );
}
