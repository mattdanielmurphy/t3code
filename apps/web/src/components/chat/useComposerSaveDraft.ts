import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { use, useEffect } from "react";

import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { composerDraftHasUserContent, useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { m } from "~/i18n/messages";
import { isInSideChatPane } from "../../lib/sideChatPane";
import { registerCommands } from "../../shortcuts/dispatcher";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { toastManager } from "../ui/toast";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";
import type { ChatComposerProps } from "./ChatComposer";

/**
 * Save as draft: drafts already autosave, so this only makes keeping one explicit. A new-thread
 * draft stays in the sidebar while a fresh composer opens in its project; an existing thread's
 * text stays in its composer.
 */
export function useComposerSaveDraft(input: {
  readonly environmentId: EnvironmentId;
  readonly activeProjectId: ProjectId | null;
  readonly routeKind: ChatComposerProps["routeKind"];
  readonly composerDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly promptRef: ChatComposerProps["promptRef"];
  readonly routeThreadRef: ChatComposerProps["routeThreadRef"];
  readonly canSaveDraft: boolean;
  readonly isRevertingCheckpoint: () => boolean;
}) {
  const {
    environmentId,
    activeProjectId,
    routeKind,
    composerDraftTarget,
    promptRef,
    routeThreadRef,
    canSaveDraft,
    isRevertingCheckpoint,
  } = input;
  const handleNewThread = useNewThreadHandler();

  const saveDraft = useStableCallback(() => {
    if (!canSaveDraft || isRevertingCheckpoint()) return;
    const { getComposerDraft, setPrompt } = useComposerDraftStore.getState();
    const draft = getComposerDraft(composerDraftTarget);
    if (promptRef.current.trim().length === 0 && !composerDraftHasUserContent(draft)) return;
    if (routeKind === "draft" && activeProjectId) {
      // The new-thread handler keeps a draft that has content and opens another beside it.
      if (draft?.prompt !== promptRef.current) setPrompt(composerDraftTarget, promptRef.current);
      void handleNewThread(scopeProjectRef(environmentId, activeProjectId));
    }
    toastManager.add({
      type: "info",
      title: m(msg("Saved as draft")),
      timeout: 1500,
      data: { hideCopyButton: true },
    });
  });

  const handleShortcut = useStableCallback((event: KeyboardEvent) => {
    // Always claim the shortcut so the browser save dialog never opens, even with nothing to save.
    event.preventDefault();
    event.stopPropagation();
    if (isCommandPaletteOpen()) return;
    saveDraft();
  });
  // Capture phase while the composer is mounted, so Mod+S never reaches the browser's save
  // dialog even when a focused widget (the model picker search) stops the key.
  const embedded = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const readShortcutContext = useStableCallback(() => ({
    terminalOpen: Boolean(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        routeThreadRef,
      ).terminalOpen,
    ),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the capture-phase save-draft shortcut with the command registry while the composer is mounted
  useEffect(() => {
    if (hiddenThread) return;
    return registerCommands(
      { "composer.saveDraft": handleShortcut },
      {
        capture: true,
        context: readShortcutContext,
        // A side chat's composer takes the keys pressed in its pane; the main one takes the rest.
        when: (event) => isInSideChatPane(event.target) === embedded,
      },
    );
  }, [embedded, hiddenThread, handleShortcut, readShortcutContext]);

  return { saveDraft };
}
