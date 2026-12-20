import "./archiveVoiceRecording";
import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { voiceRecordings } from "./voiceRecordingStore";

const announced = new Set<string>();
let storageWarningShown = false;

export function useVoiceRecordingRecovery(): void {
  const navigate = useNavigate();
  useEffect(() => {
    const actionProps = {
      children: m(msg("Open recordings")),
      onClick: () => void navigate({ to: "/settings/voice", hash: "recent-recordings" }),
    };
    const notice = () => {
      const records = voiceRecordings.getSnapshot();
      if (voiceRecordings.storageFailed) {
        if (storageWarningShown || !records.some((record) => record.samples > 0)) return;
        storageWarningShown = true;
        toastManager.add({
          type: "warning",
          title: m(msg("Recording storage is unavailable")),
          description: m(
            msg("Keep this window open and download your audio from Recent recordings."),
          ),
          actionProps,
        });
        return;
      }
      const latest = records[0];
      if (
        !latest?.samples ||
        announced.has(latest.id) ||
        voiceRecordings.isActive(latest.id) ||
        (latest.status !== "interrupted" && latest.status !== "failed")
      )
        return;
      announced.add(latest.id);
      toastManager.add({
        type: "warning",
        timeout: 15_000,
        title: m(msg("Interrupted voice recordings were saved")),
        actionProps,
      });
    };
    const unsubscribe = voiceRecordings.subscribe(notice);
    void voiceRecordings.initialize();
    notice();
    return unsubscribe;
  }, [navigate]);
}
