import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  AudioLinesIcon,
  EarIcon,
  MicIcon,
  PhoneIcon,
  PhoneOffIcon,
  RotateCcwIcon,
  SendIcon,
  Volume2Icon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import type { MessageId, OrchestrationV2ThreadShell, ScopedThreadRef } from "@t3tools/contracts";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
} from "@t3tools/contracts";
import {
  downloadEnvironmentSpeechModel,
  getEnvironmentSpeechStatus,
  getSpeechModelDownloadOutcome,
  transcribeEnvironmentPcm,
  voiceInputBlocksSubmission,
} from "@t3tools/client-runtime/voice-input";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { isLoopbackHostname } from "~/environments/primary/target";
import { getClientSettings, useClientSettingsHydrated } from "~/hooks/useSettings";
import { isMacPlatform, newMessageId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "~/speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "~/speech/voiceConsent";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "~/speech/voiceInputSession";
import { useEnvironment, usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { VoiceCall, isYourTurnKey, type ReplyPhase, type VoiceState } from "./threadVoice";
import { openCallAudio } from "./threadVoiceAudio";
import { spokenVoiceReply, voiceReply } from "./threadVoiceReply";

type Target = ScopedThreadRef &
  Pick<OrchestrationV2ThreadShell, "title" | "runtimeMode" | "interactionMode">;

function followReply(
  target: Target,
  id: MessageId,
  signal: AbortSignal,
  phase: (value: ReplyPhase) => void,
) {
  const atom = environmentThreadDetails.threadAtom({
    environmentId: target.environmentId,
    threadId: target.threadId,
  });
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      unsubscribe();
      reject(signal.reason);
    };
    const inspect = () => {
      const projection = appAtomRegistry.get(atom)?.projection;
      const result = projection && voiceReply(projection, target, id);
      if (!result) return;
      if ("phase" in result) return phase(result.phase);
      unsubscribe();
      signal.removeEventListener("abort", abort);
      if ("failed" in result) return reject(new Error("Turn failed"));
      resolve(spokenVoiceReply(result.reply));
    };
    const unsubscribe = appAtomRegistry.subscribe(atom, inspect);
    signal.addEventListener("abort", abort, { once: true });
    inspect();
  });
}

export function ThreadVoiceButton(props: Target) {
  const [open, setOpen] = useState(false);
  const hangUp = useCallback(() => setOpen(false), []);
  if (!window.desktopBridge || !isMacPlatform(navigator.platform)) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            className="[-webkit-app-region:no-drag]"
            aria-label="Voice call in this thread"
            title="Voice call in this thread"
          />
        }
      >
        <PhoneIcon />
      </PopoverTrigger>
      <PopoverPopup align="start" width="md">
        {open && (
          <CallPanel
            key={JSON.stringify([
              props.environmentId,
              props.threadId,
              props.runtimeMode,
              props.interactionMode,
            ])}
            target={props}
            hangUp={hangUp}
          />
        )}
      </PopoverPopup>
    </Popover>
  );
}

function CallPanel({ target, hangUp }: { target: Target; hangUp: () => void }) {
  // Watch dictation for revocation and microphone contention only. Start call is
  // a separate, one-call opt-in to this Mac, regardless of where dictation goes.
  const destination = useVoiceTranscriptionDestination();
  const { grantId } = destination;
  const hydrated = useClientSettingsHydrated();
  const session = useRetainedVoiceInputSession(destination);
  const checking =
    !hydrated || (!session && (destination.prepared !== null || destination.onDevice));
  const busy = voiceInputBlocksSubmission(useVoiceInputSessionSnapshot(session).state);
  const primary = usePrimaryEnvironmentId();
  const connection = Option.getOrNull(usePreparedConnection(primary));
  const url = connection && URL.parse(connection.httpBaseUrl);
  const prepared =
    connection?.environmentId === primary &&
    connection.target._tag === "PrimaryConnectionTarget" &&
    url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    isLoopbackHostname(url.hostname)
      ? connection
      : null;
  const supported =
    useEnvironment(primary)?.serverConfig?.environment.capabilities.voiceTranscription;
  const canCall = useEnvironmentScope(primary, AuthOrchestrationOperateScope);
  const canDownload = useEnvironmentScope(primary, AuthSettingsWriteScope);
  const ready = !checking && !!grantId && !!prepared && supported && canCall && !busy;
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [status, setStatus] = useState<VoiceState | "Starting" | null>(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<{ modelId: string; model: string; size: number } | null>(
    null,
  );
  const [downloading, setDownloading] = useState(false);
  const active = useRef<{ call: VoiceCall; stop: AbortController } | null>(null);
  const surface = useRef<HTMLDivElement>(null);

  const end = useCallback(() => {
    active.current?.call.close();
    active.current?.stop.abort();
    active.current = null;
  }, []);
  // A cached background ChatView must never retain its microphone or change the destination.
  useLayoutEffect(() => {
    if (!ready) return;
    const leave = () => {
      if (!active.current) return;
      end();
      hangUp();
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", leave);
      if (active.current) {
        end();
        setStatus(null);
      }
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Replacing a connection, grant or session ends the old call even when both are ready.
  }, [end, hangUp, prepared, grantId, ready, session]);

  async function downloadModel() {
    if (!ready || !prepared || !missing || !canDownload || downloading) return;
    setDownloading(true);
    setError("");
    try {
      // Download the selected model only. Never write the speech or dictation settings.
      const result = await runEnvironmentSpeech(
        downloadEnvironmentSpeechModel(prepared, missing.modelId),
      );
      if (getSpeechModelDownloadOutcome(result, missing.modelId) === "incomplete") {
        setError("Download incomplete. Try again.");
        return;
      }
      setMissing(null);
    } catch {
      setError("Couldn’t download the model. Check your connection and try again.");
    } finally {
      setDownloading(false);
    }
  }

  async function start() {
    if (active.current || !ready || !prepared || !grantId || missing) return;
    const consent = bindAudioGrant(grantId);
    const stop = new AbortController();
    const { signal } = stop;
    const allowed = () =>
      !signal.aborted &&
      consent() &&
      (!session || !voiceInputBlocksSubmission(session.state)) &&
      !document.hidden &&
      document.hasFocus();
    const fail = (message: string) => {
      if (signal.aborted) return;
      end();
      setError(message);
      setStatus(null);
    };
    let speak: Awaited<ReturnType<typeof openCallAudio>>;
    const call = new VoiceCall({
      allowed,
      fail,
      update: setStatus,
      transcribe: async (pcm, transcriptionSignal) => {
        const settings = getClientSettings();
        const result = await runEnvironmentSpeech(
          transcribeEnvironmentPcm(
            prepared,
            pcm,
            {
              ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
              speechLanguage: settings.speechLanguage,
              speechCustomWords: settings.speechCustomWords,
              speechSilenceFiltering: true,
            },
            allowed,
          ),
          { signal: transcriptionSignal },
        );
        return result.text;
      },
      reply: async (text, turn, phase) => {
        if (!allowed()) throw new Error("Voice permission changed");
        const messageId = newMessageId();
        const result = await startTurn({
          environmentId: target.environmentId,
          input: {
            threadId: target.threadId,
            message: { messageId, role: "user", text, attachments: [] },
            runtimeMode: target.runtimeMode,
            interactionMode: target.interactionMode,
            dispatchMode: "queue",
          },
        });
        if (result._tag === "Failure") throw new Error("Turn could not start");
        return followReply(target, messageId, turn, phase);
      },
      speak: (text, turn, started) => speak(text, turn, started),
    });
    active.current = { stop, call };
    setError("");
    setStatus("Starting");
    surface.current?.focus();
    try {
      const available = await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared), {
        signal,
      });
      if (signal.aborted) return;
      if (!allowed()) return fail("Voice access changed. Start the call again.");
      if (!available.supported) return fail("Local transcription is unavailable on this Mac.");
      if (available.state === "missing-model") {
        end();
        setStatus(null);
        setMissing(available);
        return;
      }
      if (available.state !== "ready") return fail("Local speech is busy or unavailable.");
      speak = await openCallAudio(
        signal,
        (pcm) => call.frame(pcm),
        () => fail("Microphone disconnected."),
        allowed,
      );
      if (!signal.aborted)
        setStatus({ phase: "Listening", hasSpeech: false, heard: "", retry: false });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "NotAllowedError")
        return fail(
          "Allow Slub Code in System Settings → Privacy & Security → Microphone, then try again.",
        );
      fail("Could not start. Check local speech, microphone access and echo cancellation.");
    }
  }

  const state = status && status !== "Starting" ? status : null;
  const interrupt = state && state.phase !== "Listening" && state.phase !== "Transcribing";
  return (
    <div
      ref={surface}
      tabIndex={-1}
      role="group"
      aria-label="Thread voice call"
      className="flex flex-col gap-3 text-sm outline-none"
      onKeyDown={(event) => {
        if (state?.hasSpeech && isYourTurnKey(event.nativeEvent, event.currentTarget)) {
          event.preventDefault();
          event.stopPropagation();
          active.current?.call.yourTurn();
        }
      }}
    >
      <div className="max-h-16 overflow-y-auto font-medium wrap-anywhere">{target.title}</div>
      {checking ? (
        <p>Checking voice settings…</p>
      ) : !grantId ? (
        <div role="alert">
          Voice input is off. Choose a “Transcribe with” option in{" "}
          <Link className="underline" to="/settings/voice" hash="voice-transcription-destination">
            Voice settings
          </Link>{" "}
          to enable it.
        </div>
      ) : busy ? (
        <p>Finish dictation before starting a call.</p>
      ) : !prepared ? (
        <p role="alert">Connect to this Mac’s local environment to start a call.</p>
      ) : !canCall ? (
        <p role="alert">You need permission to run turns on this Mac to start a call.</p>
      ) : !supported ? (
        <p role="alert">Local transcription is unavailable on this Mac.</p>
      ) : missing ? (
        <>
          <p>Calls need {missing.model} on this Mac. Your dictation settings won’t change.</p>
          {canDownload ? (
            <Button size="sm" disabled={downloading} onClick={() => void downloadModel()}>
              {downloading
                ? "Downloading…"
                : `Download model (${Math.ceil(missing.size / 1_000_000)} MB)`}
            </Button>
          ) : (
            <p role="alert">Ask the Mac’s owner to download the model.</p>
          )}
        </>
      ) : !status ? (
        <p>
          Starting a call turns on your microphone. Audio stays in memory on this Mac. Pauses send
          text to this thread. Close this panel to hang up. Dictation stays unchanged.
        </p>
      ) : null}
      {ready && error && <p role="alert">{error}</p>}
      {status && (
        <div role="status" className="flex items-center gap-2">
          {state?.phase === "Speaking" ? (
            <Volume2Icon size={16} />
          ) : state?.phase === "Listening" ? (
            state.hasSpeech ? (
              <AudioLinesIcon size={16} />
            ) : (
              <MicIcon size={16} />
            )
          ) : (
            <Spinner />
          )}
          {state?.phase ?? "Starting"}
        </div>
      )}
      {state?.heard && (
        <div className="flex gap-2 text-muted-foreground">
          <EarIcon size={16} className="shrink-0" />
          <span className="max-h-20 overflow-y-auto wrap-anywhere">
            Heard “
            {state.heard.length > 180 ? state.heard.slice(-180).replace(/^\S*\s/, "") : state.heard}
            ”
          </span>
        </div>
      )}
      {state?.notice && <p role="alert">{state.notice}</p>}
      {state?.retry && (
        <p role="alert">
          Local transcription failed. Unsent audio stays in memory until you retry or hang up.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!status && ready && !missing && (
          <Button size="sm" onClick={() => void start()}>
            <PhoneIcon />
            Start call
          </Button>
        )}
        {state?.retry && (
          <Button size="sm" onClick={() => active.current?.call.retry()}>
            <RotateCcwIcon />
            Retry locally
          </Button>
        )}
        {state &&
          !state.retry &&
          (interrupt ? (
            <Button size="sm" onClick={() => active.current?.call.interrupt()}>
              <MicIcon />
              Interrupt
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!state.hasSpeech}
              onClick={() => active.current?.call.yourTurn()}
            >
              <SendIcon />
              Your Turn
            </Button>
          ))}
        {status && (
          <Button
            variant="ghost-destructive"
            size="sm"
            onClick={() => {
              end();
              hangUp();
            }}
          >
            <PhoneOffIcon />
            Hang up
          </Button>
        )}
      </div>
    </div>
  );
}
