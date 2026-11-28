import { useEffect, useState } from "react";
import type { VoiceTranscriptionDestination } from "@t3tools/contracts";
import { Option } from "effect";
import {
  getCloudSpeechKeys,
  getCloudSpeechModels,
  getEnvironmentSpeechStatus,
} from "@t3tools/client-runtime/voice-input";
import { usePrimaryEnvironmentId, useEnvironment } from "../web/src/state/environments";
import { usePreparedConnection } from "../web/src/state/session";
import { useAppleSpeechLocales } from "../web/src/speech/appleSpeech";
import { chooseAudioDestination, useAudioChoice } from "../web/src/speech/voiceConsent";
import { runEnvironmentSpeech } from "../web/src/speech/runEnvironmentSpeech";
import { firstRunDestination, OPENROUTER_WHISPER } from "./firstRun";

/** A saved key can only be seen once the local server answers; Apple Speech must not wait forever. */
const KEY_LOOKUP_PATIENCE_MS = 6_000;

// Called by the shared destination hook, so Settings, composers and text fields agree.
export function useFirstRunDictation() {
  const choice = useAudioChoice();
  const appleAvailable = useAppleSpeechLocales().length > 0;
  const environmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const [impatient, setImpatient] = useState(false);
  useEffect(() => {
    if (choice !== null) return;
    const timer = setTimeout(() => setImpatient(true), KEY_LOOKUP_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [choice]);
  useEffect(() => {
    if (choice !== null) return;
    let cancelled = false;
    const select = (destination: ReturnType<typeof firstRunDestination>) => {
      // Another editor/tab or a Settings action may have chosen while probes were pending.
      if (!cancelled && destination && localStorage.getItem("t3code:voice-audio-grant:v1") === null)
        chooseAudioDestination(destination as VoiceTranscriptionDestination);
    };
    // Without a connection there are no keys to find, so Apple Speech is all that can be chosen.
    if (!prepared || !environmentId) {
      if (appleAvailable && (!environmentId || impatient)) select({ kind: "device" });
      return () => {
        cancelled = true;
      };
    }
    void (async () => {
      const keys = environment?.serverConfig?.environment.capabilities.cloudVoiceTranscription
        ? await runEnvironmentSpeech(getCloudSpeechKeys(prepared)).catch(() => undefined)
        : undefined;
      if (cancelled) return;
      const openRouterWhisperListed = keys?.openrouter
        ? await runEnvironmentSpeech(getCloudSpeechModels(prepared))
            .then(({ models }) => models.some((model) => model.id === OPENROUTER_WHISPER))
            .catch(() => false)
        : false;
      if (cancelled) return;
      const apple =
        appleAvailable ||
        ((await window.desktopBridge?.appleSpeech?.supportedLocales().catch(() => [] as string[]))
          ?.length ?? 0) > 0;
      if (cancelled) return;
      const preferred = firstRunDestination({
        appleAvailable: apple,
        environmentId,
        ...(keys ? { keys } : {}),
        openRouterWhisperListed,
      });
      if (preferred) return select(preferred);
      const status = await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared)).catch(
        () => null,
      );
      select(
        firstRunDestination({
          appleAvailable: false,
          environmentId,
          environmentReady: status?.supported === true && status.state === "ready",
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [choice, appleAvailable, prepared, environmentId, environment?.serverConfig, impatient]);
}
