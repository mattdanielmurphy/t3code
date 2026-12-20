import "./extensionThemeBridge";
import { ConversationHelpHost } from "./ConversationHelp";
import { refreshTheme } from "../web/src/hooks/useTheme";
import { seedSlubTheme } from "./slubTheme";
import { useFirstRunDictation } from "./useFirstRunDictation";
import { useSessionRestore } from "./useSessionRestore";
import { ThreadSummaryHost } from "./ThreadSummary";
import { SlubAutoLink } from "./SlubAutoLink";
import { useSelfUpdatePoll } from "./useSelfUpdate";
import { useWebUpdate } from "./useWebUpdate";
import { useVoiceRecordingRecovery } from "./useVoiceRecordingRecovery";
import { TaskDraftSync } from "./TaskDraftSync";
import { SelfUpdateFailureDialog } from "./SelfUpdateFailureDialog";
import { SelfUpdateNewThreadDialog } from "./SelfUpdateNewThreadDialog";
import { ExtensionSidebarBridge } from "./ExtensionSidebar";

try {
  // The page has already painted the standard theme by now, so repaint with the one just picked.
  if (seedSlubTheme(window.localStorage)) refreshTheme();
} catch {
  // Storage is unavailable: the standard theme stays.
}

export function SlubBootstrap() {
  useSessionRestore();
  useFirstRunDictation();
  useWebUpdate();
  const newThreadDecision = useSelfUpdatePoll();
  useVoiceRecordingRecovery();
  return (
    <>
      <ConversationHelpHost />
      <TaskDraftSync />
      <SelfUpdateFailureDialog />
      <SelfUpdateNewThreadDialog decide={newThreadDecision} />
      <ThreadSummaryHost />
      <SlubAutoLink />
      <ExtensionSidebarBridge />
    </>
  );
}
