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
import type { MessageId, OrchestrationV2ThreadShell, ScopedThreadRef } from "@t3tools/contracts";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } from "@t3tools/contracts";
import { speakableText } from "@t3tools/client-runtime/read-aloud";
import {
  getEnvironmentSpeechStatus,
  transcribeEnvironmentPcm,
  voiceInputBlocksSubmission,
} from "@t3tools/client-runtime/voice-input";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { getClientSettings } from "~/hooks/useSettings";
import { isMacPlatform, newMessageId } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "~/speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "~/speech/voiceConsent";
import {
  useRetainedVoiceInputSession,
  useVoiceInputSessionSnapshot,
} from "~/speech/voiceInputSession";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

import { VoiceCall, isYourTurnKey, type ReplyPhase, type VoiceState } from "./threadVoice";
import { openCallAudio } from "./threadVoiceAudio";
import { voiceReply } from "./threadVoiceReply";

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
      const answer = speakableText(result.reply);
      // Keep spoken answers brief. The complete response stays in the conversation.
      resolve(
        answer.length <= 480
          ? answer
          : answer.slice(0, 460).replace(/\s+\S*$/, "") + ". More in the thread.",
      );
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
  const destination = useVoiceTranscriptionDestination();
  const { prepared, grantId } = destination;
  const primary = usePrimaryEnvironmentId();
  const session = useRetainedVoiceInputSession(destination);
  const busy = voiceInputBlocksSubmission(useVoiceInputSessionSnapshot(session).state);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [status, setStatus] = useState<VoiceState | "Starting" | null>(null);
  const [error, setError] = useState("");
  const active = useRef<{ call: VoiceCall; stop: AbortController } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const local =
    prepared &&
    grantId &&
    !destination.cloudProvider &&
    prepared.environmentId === primary &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(prepared.httpBaseUrl).hostname);

  const end = useCallback(() => {
    active.current?.call.close();
    active.current?.stop.abort();
    active.current = null;
  }, []);
  // A cached background ChatView must never retain its microphone or change the destination.
  useLayoutEffect(() => {
    if (!local || !prepared || !grantId || busy) return;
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
  }, [end, hangUp, prepared, grantId, busy, local]);

  async function start() {
    if (active.current || !local || !session || busy) return;
    const consent = bindAudioGrant(grantId);
    const stop = new AbortController();
    const { signal } = stop;
    const allowed = () =>
      !signal.aborted &&
      consent() &&
      !voiceInputBlocksSubmission(session.state) &&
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
      if (!available.supported || available.state === "missing-model")
        return fail("Install a local transcription model in Settings → Voice first.");
      if (available.state !== "ready" || !allowed())
        return fail("Local speech is busy or unavailable.");
      speak = await openCallAudio(
        signal,
        (pcm) => call.frame(pcm),
        () => fail("Microphone disconnected."),
        allowed,
      );
      if (!signal.aborted)
        setStatus({ phase: "Listening", hasSpeech: false, heard: "", retry: false });
    } catch {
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
      {!local || error ? (
        <div role="alert">
          {error || "Choose this Mac’s local transcription model for calls."}{" "}
          <Link className="underline" to="/settings/voice" hash="voice-transcription-destination">
            Voice settings
          </Link>
        </div>
      ) : busy ? (
        <p>Finish dictation before starting a call.</p>
      ) : !status ? (
        <p>
          Pauses send your words to this thread. Audio stays in memory on this Mac. Closing this
          panel ends the call.
        </p>
      ) : null}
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
        {!status && local && !busy && (
          <Button size="sm" disabled={!session} onClick={() => void start()}>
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
