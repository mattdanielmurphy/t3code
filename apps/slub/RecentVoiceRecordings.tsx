import { useState, useSyncExternalStore } from "react";
import { msg, useGT, useMessages } from "gt-react";
import { CopyIcon, DownloadIcon, HistoryIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { Button } from "../web/src/components/ui/button";
import { toastManager } from "../web/src/components/ui/toast";
import { SettingsSection } from "../web/src/components/settings/settingsLayout";
import { useClientSettings } from "../web/src/hooks/useSettings";
import { useVoiceTranscriptionDestination } from "../web/src/speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "../web/src/speech/voiceConsent";
import { transcribeSavedAudio } from "./overrides/browserVoiceInput";
import { retryVoiceRecording } from "./recordingRecovery";
import { recordingWav, voiceRecordings, type VoiceRecording } from "./voiceRecordingStore";

const STATUS_LABELS = {
  recording: msg("Recording"),
  transcribing: msg("Transcribing"),
  done: msg("Transcribed"),
  failed: msg("Transcription failed"),
  interrupted: msg("Recording interrupted"),
};

export function RecentVoiceRecordings() {
  const gt = useGT();
  const messages = useMessages();
  const recordings = useSyncExternalStore(voiceRecordings.subscribe, voiceRecordings.getSnapshot);
  const destination = useVoiceTranscriptionDestination();
  const settings = useClientSettings();
  const [busy, setBusy] = useState<string | null>(null);
  const report = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt("Could not recover this recording"),
      description: error instanceof Error ? error.message : String(error),
    });
  const retry = async (record: VoiceRecording) => {
    setBusy(record.id);
    try {
      const hasAudioConsent = destination.grantId
        ? bindAudioGrant(destination.grantId)
        : () => false;
      await retryVoiceRecording(record.id, (pcm) =>
        transcribeSavedAudio({
          pcm,
          prepared: destination.prepared,
          provider: destination.cloudProvider,
          model: destination.cloudModel,
          recordingOptions: settings,
          signal: new AbortController().signal,
          hasAudioConsent,
        }),
      );
    } catch (error) {
      report(error);
    }
    setBusy(null);
  };
  const download = async (record: VoiceRecording) => {
    try {
      const audio = await voiceRecordings.read(record.id);
      if (!audio) {
        report(new Error(gt("Saved audio is unavailable.")));
        return;
      }
      const url = URL.createObjectURL(recordingWav(await audio.arrayBuffer()));
      const link = document.createElement("a");
      link.href = url;
      link.download = `dictation-${new Date(record.createdAt).toISOString().replaceAll(":", "-")}.wav`;
      link.click();
      // Let the browser consume the download URL before releasing it.
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) {
      report(error);
    }
  };
  return (
    <SettingsSection id="recent-recordings" title={gt("Recent recordings")} variant="plain">
      <p className="px-3 pb-2 text-sm text-muted-foreground">
        {gt(
          "Audio stays on this device for 7 days, up to 200 MB. Retry uses your current voice destination and keeps completed segments.",
        )}
      </p>
      {voiceRecordings.storageFailed && (
        <p role="alert" className="text-sm text-destructive">
          {gt("Recording storage is unavailable. Keep this window open and download your audio.")}
        </p>
      )}
      {recordings.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <HistoryIcon className="size-4" />
          {gt("No recent recordings")}
        </p>
      )}
      <div className="max-h-96 space-y-3 overflow-y-auto">
        {recordings.map((record) => {
          const active = record.status === "recording" || record.status === "transcribing";
          const working = busy === record.id || active || voiceRecordings.isActive(record.id);
          return (
            <article key={record.id} className="min-w-0 space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <time dateTime={new Date(record.createdAt).toISOString()}>
                  {new Date(record.createdAt).toLocaleString()}
                </time>
                <span>
                  {Math.floor(record.duration / 60)}:
                  {String(Math.floor(record.duration % 60)).padStart(2, "0")} ·{" "}
                  {messages(STATUS_LABELS[record.status])}
                </span>
              </div>
              <p className="break-words text-xs text-muted-foreground">
                {[record.label, record.destination].filter(Boolean).join(" · ")}
              </p>
              {record.transcript && (
                <p className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm">
                  {record.transcript}
                </p>
              )}
              {record.status === "failed" && record.lastError && (
                <p className="break-words text-xs text-destructive">{record.lastError}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {record.status !== "done" && (
                  <Button
                    size="xs"
                    disabled={
                      busy !== null ||
                      working ||
                      record.samples === 0 ||
                      (!destination.prepared && !destination.onDevice)
                    }
                    onClick={() => void retry(record)}
                  >
                    <RefreshCwIcon />
                    {working ? messages(STATUS_LABELS[record.status]) : gt("Retry transcription")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!record.transcript}
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(record.transcript)
                      .then(() => {
                        toastManager.add({ type: "success", title: gt("Transcript copied") });
                      })
                      .catch(report);
                  }}
                >
                  <CopyIcon />
                  {gt("Copy transcript")}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={active || record.samples === 0}
                  onClick={() => void download(record)}
                >
                  <DownloadIcon />
                  {gt("Download audio")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={working}
                  onClick={() => voiceRecordings.delete(record.id)}
                >
                  <Trash2Icon />
                  {gt("Delete", { $context: "verb, deletes a saved voice recording" })}
                </Button>
              </div>
            </article>
          );
        })}
      </div>
    </SettingsSection>
  );
}
