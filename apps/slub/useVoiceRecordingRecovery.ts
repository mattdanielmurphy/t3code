import "./archiveVoiceRecording";
import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { voiceRecordings } from "./voiceRecordingStore";

let announced = false;
let storageWarningShown = false;

export function useVoiceRecordingRecovery(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let disposed = false;
    const unsubscribe = voiceRecordings.subscribe(() => {
      if (
        storageWarningShown ||
        !voiceRecordings.storageFailed ||
        !voiceRecordings.getSnapshot().some((record) => record.samples > 0)
      )
        return;
      storageWarningShown = true;
      toastManager.add({
        type: "warning",
        title: m(msg("Recording storage is unavailable")),
        description: m(
          msg("Keep this window open and download your audio from Recent recordings."),
        ),
        actionProps: {
          children: m(msg("Open recordings")),
          onClick: () => void navigate({ to: "/settings/voice", hash: "recent-recordings" }),
        },
      });
    });
    void voiceRecordings.initialize().then((interrupted) => {
      if (disposed || announced || interrupted.length === 0) return;
      announced = true;
      toastManager.add({
        type: "warning",
        title: m(msg("Interrupted voice recordings were saved")),
        actionProps: {
          children: m(msg("Open recordings")),
          onClick: () => void navigate({ to: "/settings/voice", hash: "recent-recordings" }),
        },
      });
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [navigate]);
}
