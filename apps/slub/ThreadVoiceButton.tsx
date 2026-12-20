import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  AudioLinesIcon,
  EarIcon,
  MicIcon,
  PhoneIcon,
  PhoneOffIcon,
  RotateCcwIcon,
  SendIcon,
  Volume2Icon,
  XIcon,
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
  synthesizeSpeech,
  transcribeEnvironmentPcm,
  voiceInputBlocksSubmission,
} from "@t3tools/client-runtime/voice-input";
import { Button } from "~/components/ui/button";
import { ComposerControl, ComposerControlIcon } from "~/components/chat/ComposerControl";
import { Spinner } from "~/components/ui/spinner";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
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

import {
  VoiceCall,
  VoiceUnavailable,
  isYourTurnKey,
  type ReplyPhase,
  type VoiceState,
} from "./threadVoice";
import { openCallAudio } from "./threadVoiceAudio";
import { VoiceReplyPieces } from "./threadVoiceReply";

export type ThreadVoiceTarget = ScopedThreadRef &
  Pick<OrchestrationV2ThreadShell, "title" | "runtimeMode" | "interactionMode">;
type Target = ThreadVoiceTarget;

async function* followReply(
  target: Target,
  id: MessageId,
  signal: AbortSignal,
  phase: ((value: ReplyPhase) => void) | undefined,
  reader = new VoiceReplyPieces(),
) {
  const atom = environmentThreadDetails.threadAtom({
    environmentId: target.environmentId,
    threadId: target.threadId,
  });
  signal.throwIfAborted();
  let change = Promise.withResolvers<void>();
  const wake = () => change.resolve();
  const unsubscribe = appAtomRegistry.subscribe(atom, wake);
  const abort = () => {
    unsubscribe();
    wake();
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (!signal.aborted) {
      change = Promise.withResolvers<void>();
      const projection = appAtomRegistry.get(atom)?.projection;
      if (projection) {
        const { state, pieces } = reader.read(projection, target, id);
        if (state && "failed" in state) throw new Error("Turn failed");
        if (state && "phase" in state) phase?.(state.phase);
        for (const piece of pieces) {
          signal.throwIfAborted();
          yield piece;
        }
        if (state && "reply" in state) return;
        if (pieces.length) continue;
      }
      await change.promise;
    }
  } finally {
    if (!signal.aborted) unsubscribe();
    signal.removeEventListener("abort", abort);
  }
}

export function ThreadVoiceButton(
  props: Target & {
    panelHost?: RefObject<HTMLDivElement | null>;
    onOpenChange?: (open: boolean) => void;
    onTranscript?: (text: string) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const { onOpenChange, onTranscript } = props;
  useLayoutEffect(() => () => onOpenChange?.(false), [onOpenChange]);
  const hangUp = useCallback(() => {
    setOpen(false);
    onOpenChange?.(false);
    trigger.current?.focus();
  }, [onOpenChange]);
  if (!isMacPlatform(navigator.platform)) return null;
  const panel = open ? (
    <CallPanel id={id} target={props} hangUp={hangUp} onTranscript={onTranscript} />
  ) : null;
  return (
    <>
      <SharedTooltipTrigger
        label="Talk hands-free and hear replies"
        render={
          <ComposerControl
            ref={trigger}
            className="border-primary/20 bg-primary/10 px-2 text-primary hover:bg-primary/20 hover:text-primary aria-expanded:bg-primary/20"
            aria-label="Voice call in this thread"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => {
              if (open) hangUp();
              else {
                setOpen(true);
                onOpenChange?.(true);
              }
            }}
          />
        }
      >
        <ComposerControlIcon icon={PhoneIcon} className="text-current" />
        <span data-composer-control-label className="@max-[380px]/composer-surface:sr-only">
          Voice call
        </span>
      </SharedTooltipTrigger>
      {props.panelHost?.current ? createPortal(panel, props.panelHost.current) : panel}
    </>
  );
}

function CallPanel({
  id,
  target,
  hangUp,
  onTranscript,
}: {
  id: string;
  target: Target;
  hangUp: () => void;
  onTranscript?: ((text: string) => void) | undefined;
}) {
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
    const projection = appAtomRegistry.get(
      environmentThreadDetails.threadAtom({
        environmentId: target.environmentId,
        threadId: target.threadId,
      }),
    )?.projection;
    const activeRun =
      projection?.thread.id === target.threadId
        ? (projection.runs.findLast(
            (run) =>
              run.threadId === target.threadId &&
              ["starting", "preparing", "running", "waiting"].includes(run.status),
          ) ??
          projection.runs.find(
            (run) => run.threadId === target.threadId && run.status === "queued",
          ))
        : undefined;
    const joined = activeRun && projection ? new VoiceReplyPieces(projection.turnItems) : null;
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
    let audio: Awaited<ReturnType<typeof openCallAudio>>;
    type Clip = { text: string; buffer: AudioBuffer };
    // Preserve both the interrupted clip and the one being prepared ahead of it.
    const playback = new WeakMap<
      AsyncIterable<string>,
      {
        current: Promise<Clip | null>;
        upcoming: Promise<Clip | null> | undefined;
      }
    >();
    const call = new VoiceCall({
      allowed,
      fail,
      update: setStatus,
      ...(onTranscript ? { preview: onTranscript } : {}),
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
      speak: async (pieces, turn, events) => {
        const input = pieces[Symbol.asyncIterator]();
        const prepare = async () => {
          const next = await input.next();
          if (next.done) return null;
          events.observation.throwIfAborted();
          if (!allowed()) throw new Error("Voice permission changed");
          try {
            const bytes = await runEnvironmentSpeech(synthesizeSpeech(prepared, next.value), {
              signal: events.observation,
            });
            events.observation.throwIfAborted();
            return { text: next.value, buffer: await audio.decode(bytes) };
          } catch {
            events.observation.throwIfAborted();
            throw new VoiceUnavailable({
              message: "Speechify couldn’t speak. The reply is in the thread.",
            });
          }
        };
        const cursor = playback.get(pieces) ?? { current: prepare(), upcoming: undefined };
        playback.set(pieces, cursor);
        while (!turn.aborted) {
          const clip = await cursor.current;
          turn.throwIfAborted();
          if (!clip) return;
          cursor.upcoming ??= prepare();
          void cursor.upcoming.catch(() => undefined);
          if (!allowed()) throw new Error("Voice permission changed");
          await audio.play(clip.buffer, turn, () => events.started(clip.text));
          cursor.current = cursor.upcoming;
          cursor.upcoming = undefined;
          events.paused();
        }
      },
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
      audio = await openCallAudio(
        signal,
        (pcm) => call.frame(pcm),
        () => fail("Microphone disconnected."),
        allowed,
      );
      if (signal.aborted) return;
      if (activeRun && joined) {
        call.follow(async (turn) =>
          followReply(target, activeRun.userMessageId, turn, undefined, joined),
        );
      } else {
        setStatus({ phase: "Listening", hasSpeech: false, heard: "", retry: false });
      }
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
      id={id}
      ref={surface}
      tabIndex={-1}
      role="group"
      aria-label="Thread voice call"
      className="mx-3 mb-2 flex max-h-44 flex-col gap-2 overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm outline-none sm:mx-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          hangUp();
          return;
        }
        if (state?.hasSpeech && isYourTurnKey(event.nativeEvent, event.currentTarget)) {
          event.preventDefault();
          event.stopPropagation();
          active.current?.call.yourTurn();
        }
      }}
    >
      {!status ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 overflow-hidden font-medium wrap-anywhere">{target.title}</div>
          <Button variant="ghost" size="icon-xs" aria-label="Close voice call" onClick={hangUp}>
            <XIcon />
          </Button>
        </div>
      ) : null}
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
          Talk naturally and pause when you’re ready to send. Speechify reads the replies aloud.
          Audio stays on this Mac.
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
      {!onTranscript && state?.heard && (
        <div className="flex gap-2 text-muted-foreground">
          <EarIcon size={16} className="shrink-0" />
          <span className="max-h-20 overflow-y-auto wrap-anywhere">
            Heard “
            {state.heard.length > 180 ? state.heard.slice(-180).replace(/^\S*\s/, "") : state.heard}
            ”
          </span>
        </div>
      )}
      {state?.notice && (
        <p role="alert">
          {state.notice}
          {state.voiceUnavailable && (
            <>
              {" "}
              <Link className="underline" to="/settings/voice" hash="read-aloud">
                Check Read Aloud settings
              </Link>
            </>
          )}
        </p>
      )}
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
