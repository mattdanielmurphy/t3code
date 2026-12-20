import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { toastManager } from "../web/src/components/ui/toast";
import { registerVoiceRecordingArchive } from "./voiceRecordingStore";
import { streamVoiceArchive } from "./streamVoiceArchive";

const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
const send = bridge?.archiveDictation;
if (send && bridge?.dictationArchiveEnabled?.()) {
  let warned = false;
  registerVoiceRecordingArchive(async (record, readChunk) => {
    try {
      const result = await streamVoiceArchive(send, record, readChunk);
      if (result === "low" && !warned) {
        warned = true;
        toastManager.add({
          type: "warning",
          title: m(msg("Your local dictation archive is nearly full")),
          description: m(
            msg(
              "Review saved dictations to make room. Recordings are never removed automatically from the archive.",
            ),
          ),
        });
      }
    } catch {
      toastManager.add({
        type: "warning",
        title: m(msg("Dictation archive could not save this recording")),
        description: m(
          msg(
            "It stays in Recent recordings for retry at next launch. Check free space and the local archive.",
          ),
        ),
      });
      throw new Error("Local dictation archive pending");
    }
  });
}
