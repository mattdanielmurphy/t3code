import { expect, it } from "vite-plus/test";
import { createBrowserPcmCapture } from "../overrides/browserPcmCapture";
import { voiceRecordings } from "../voiceRecordingStore";

it("a start that fails before preparing never marks the previous recording failed", async () => {
  const capture = createBrowserPcmCapture(
    {
      getMicrophoneId: () => "default",
      onLevel: () => {},
      onDurationLimit: () => {},
      onError: () => {},
    },
    async () => ({ locale: "en", transcribe: async () => "words" }),
  );
  await capture.transcriber.prepare({ signal: new AbortController().signal });
  const id = capture.recordingId!;
  voiceRecordings.append(id, new Float32Array([0.5]));
  capture.updateRecording({ status: "done", lastError: null });
  capture.updateRecording({
    status: "failed",
    lastError: "Another voice recording is already active.",
  });
  expect(voiceRecordings.get(id)).toMatchObject({ status: "done", lastError: null });
});
