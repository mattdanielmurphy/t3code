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
import { useStableCallback } from "~/hooks/useStableCallback";
import { isMacPlatform, newMessageId, newThreadId } from "~/lib/utils";
import { suppressReadAloud } from "~/readAloud";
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
import { spokenVoiceReply, VoiceReplyPieces } from "./threadVoiceReply";
import { voiceConversation } from "./voiceConversation";
import { decideVoiceTurn } from "./voiceDecisionClient";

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
  // Acknowledge newly accepted work only if the actual reply isn't ready yet.
  let waitingForReply = !!phase;
  let acknowledge = false;
  const timer = waitingForReply
    ? setTimeout(() => {
        acknowledge = true;
        wake();
      }, 250)
    : undefined;
  const abort = () => {
    clearTimeout(timer);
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
        if (pieces.length) waitingForReply = false;
        for (const piece of pieces) {
          signal.throwIfAborted();
          yield piece;
        }
        if (state && "reply" in state) return;
        if (pieces.length) continue;
      }
      if (waitingForReply && acknowledge) {
        waitingForReply = false;
        yield "Got it.";
        continue;
      }
      await change.promise;
    }
  } finally {
    clearTimeout(timer);
    if (!signal.aborted) unsubscribe();
    signal.removeEventListener("abort", abort);
  }
}

type ThreadVoiceButtonProps = Target & {
  panelHost?: RefObject<HTMLDivElement | null>;
  onOpenChange?: (open: boolean) => void;
  onTranscript?: (text: string) => void;
  isDraft?: boolean;
  onPromoteDraft?: ((signal: AbortSignal) => Promise<ScopedThreadRef | null>) | undefined;
};

export function ThreadVoiceButton(props: ThreadVoiceButtonProps) {
  if (!isMacPlatform(navigator.platform)) return null;
  return <MacThreadVoiceButton {...props} />;
}

function MacThreadVoiceButton(props: ThreadVoiceButtonProps) {
  const { onOpenChange, onTranscript, panelHost, isDraft, onPromoteDraft } = props;
  const target: Target = props;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const wasActiveRef = useRef(false);
  const returnFocusRef = useRef(false);

  // Watch dictation for revocation and microphone contention only. Starting a call is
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
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const [status, setStatus] = useState<VoiceState | "Starting" | null>(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState<{ modelId: string; model: string; size: number } | null>(
    null,
  );
  const [downloading, setDownloading] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [promotedCall, setPromotedCall] = useState<{
    target: ScopedThreadRef;
    intent: AbortController;
  } | null>(null);
  const active = useRef<{
    call: VoiceCall;
    stop: AbortController;
    releaseReadAloud: () => void;
    modes: Pick<Target, "runtimeMode" | "interactionMode">;
  } | null>(null);
  const promotion = useRef<AbortController | null>(null);
  const activeCall = status !== null;

  useLayoutEffect(() => {
    onOpenChange?.(activeCall);
  }, [activeCall, onOpenChange]);
  useLayoutEffect(() => () => onOpenChange?.(false), [onOpenChange]);

  useLayoutEffect(() => {
    if (activeCall && !wasActiveRef.current) {
      surface.current?.focus();
    } else if (!activeCall && wasActiveRef.current && returnFocusRef.current) {
      returnFocusRef.current = false;
      trigger.current?.focus();
    }
    wasActiveRef.current = activeCall;
  }, [activeCall]);

  const end = useCallback(() => {
    promotion.current?.abort();
    promotion.current = null;
    active.current?.call.close();
    active.current?.stop.abort();
    active.current?.releaseReadAloud();
    active.current = null;
  }, []);

  const hangUp = useCallback(
    (returnFocus = true) => {
      returnFocusRef.current = returnFocus;
      end();
      setPromotedCall(null);
      setStatus(null);
      setError("");
      setMissing(null);
      setFeedbackOpen(false);
    },
    [end],
  );

  const dismissFeedback = useCallback(() => {
    setFeedbackOpen(false);
    setError("");
    setMissing(null);
    trigger.current?.focus();
  }, []);

  // A cached background ChatView must never retain its microphone or change the destination.
  useLayoutEffect(() => {
    if (!ready) return;
    const leave = () => {
      if (!active.current && !promotion.current) return;
      hangUp(false);
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", leave);
      if (active.current || promotion.current) {
        returnFocusRef.current = false;
        end();
        setStatus(null);
        setFeedbackOpen(true);
      }
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Replacing a connection, grant or session ends the old call even when both are ready.
  }, [end, hangUp, prepared, grantId, ready, session]);

  // The handset stays mounted through promotion, but an active call still belongs to its modes.
  const { runtimeMode, interactionMode } = target;
  useLayoutEffect(() => {
    const modes = active.current?.modes;
    if (modes && (modes.runtimeMode !== runtimeMode || modes.interactionMode !== interactionMode)) {
      hangUp(false);
    }
  }, [runtimeMode, interactionMode, hangUp]);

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
      setFeedbackOpen(false);
    } catch {
      setError("Couldn’t download the model. Check your connection and try again.");
    } finally {
      setDownloading(false);
    }
  }

  const start = useStableCallback(async (promoted?: ScopedThreadRef) => {
    if (isDraft || active.current || !ready || !prepared || !grantId || missing) return;
    if (
      promoted &&
      (target.environmentId !== promoted.environmentId || target.threadId !== promoted.threadId)
    ) {
      return;
    }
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
      returnFocusRef.current = false;
      end();
      setError(message);
      setStatus(null);
      setFeedbackOpen(true);
    };
    let audio: Awaited<ReturnType<typeof openCallAudio>>;
    const directAnswers = new WeakMap<AbortSignal, string>();
    const conversation = voiceConversation({
      target,
      allowed,
      messageId: newMessageId,
      threadId: newThreadId,
      projection: () =>
        appAtomRegistry.get(
          environmentThreadDetails.threadAtom({
            environmentId: target.environmentId,
            threadId: target.threadId,
          }),
        )?.projection,
      decide: (input, decisionSignal) =>
        decideVoiceTurn(target.environmentId, input, decisionSignal),
      stop: async (runId) => {
        const result = await interruptTurn({
          environmentId: target.environmentId,
          input: { threadId: target.threadId, runId },
        });
        if (result._tag !== "Success") throw new Error("Could not stop the task");
      },
      dispatch: async (input) => {
        const result = await startTurn({ environmentId: target.environmentId, input });
        if (result._tag !== "Success") throw new Error("Turn could not start");
      },
    });
    const call = new VoiceCall({
      prepare: conversation.prepare,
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
        const result = await conversation.respond(text, turn);
        if ("answer" in result) {
          directAnswers.set(turn, result.answer);
          return (async function* () {
            yield spokenVoiceReply(result.answer);
          })();
        }
        return followReply(
          { ...target, threadId: result.threadId },
          result.messageId,
          turn,
          phase,
          new VoiceReplyPieces(result.previous),
        );
      },
      speak: async (pieces, turn, events) => {
        const input = pieces[Symbol.asyncIterator]();
        const prepare = async () => {
          turn.throwIfAborted();
          const next = await input.next();
          turn.throwIfAborted();
          if (next.done) return null;
          if (!allowed()) throw new Error("Voice permission changed");
          try {
            const bytes = await runEnvironmentSpeech(synthesizeSpeech(prepared, next.value), {
              signal: turn,
            });
            turn.throwIfAborted();
            const buffer = await audio.decode(bytes);
            turn.throwIfAborted();
            return { text: next.value, buffer };
          } catch {
            turn.throwIfAborted();
            const direct = directAnswers.get(events.observation);
            throw new VoiceUnavailable({
              message: direct
                ? "Speechify couldn’t speak. " + direct
                : "Speechify couldn’t speak. The reply is in the thread.",
            });
          }
        };
        let upcoming = prepare();
        while (!turn.aborted) {
          const clip = await upcoming;
          turn.throwIfAborted();
          if (!clip) return;
          upcoming = prepare();
          void upcoming.catch(() => undefined);
          if (!allowed()) throw new Error("Voice permission changed");
          await audio.play(clip.buffer, turn, () => events.started(clip.text));
          events.paused();
        }
      },
    });
    active.current = {
      stop,
      call,
      releaseReadAloud: suppressReadAloud(),
      modes: { runtimeMode, interactionMode },
    };
    setError("");
    setFeedbackOpen(false);
    setStatus("Starting");
    try {
      const available = await runEnvironmentSpeech(getEnvironmentSpeechStatus(prepared), {
        signal,
      });
      if (signal.aborted) return;
      if (!allowed()) return fail("Voice access changed. Start the call again.");
      if (!available.supported) return fail("Local transcription is unavailable on this Mac.");
      if (available.state === "missing-model") {
        returnFocusRef.current = false;
        end();
        setStatus(null);
        setMissing(available);
        setFeedbackOpen(true);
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
  });

  // Routing may resolve before React commits the new thread's modes and controls.
  useLayoutEffect(() => {
    if (isDraft || !promotedCall || promotion.current !== promotedCall.intent) return;
    promotion.current = null;
    setPromotedCall(null);
    setStatus(null);
    void start(promotedCall.target);
  }, [isDraft, promotedCall, start]);

  async function handleLaunchClick() {
    if (active.current || promotion.current) return;
    if (!ready || missing) {
      setFeedbackOpen(true);
      return;
    }
    if (!onPromoteDraft) {
      await start();
      return;
    }
    const pending = new AbortController();
    promotion.current = pending;
    setError("");
    setFeedbackOpen(false);
    setStatus("Starting");
    let promoted: ScopedThreadRef | null;
    try {
      promoted = await onPromoteDraft(pending.signal);
    } catch {
      if (pending.signal.aborted) return;
      promotion.current = null;
      returnFocusRef.current = true;
      setStatus(null);
      setError("Couldn’t create the thread. Try starting the call again.");
      setFeedbackOpen(true);
      return;
    }
    if (pending.signal.aborted) return;
    if (promoted) {
      setPromotedCall({ target: promoted, intent: pending });
      return;
    }
    promotion.current = null;
    setStatus(null);
  }

  const state = status && status !== "Starting" ? status : null;
  const interrupt = state && state.phase !== "Listening" && state.phase !== "Transcribing";
  const showBlockedOrError =
    !status && feedbackOpen && (!ready || Boolean(missing) || Boolean(error));
  const showActiveDetails =
    Boolean(status) && Boolean((!onTranscript && state?.heard) || state?.notice || state?.retry);

  const secondaryPanel = showBlockedOrError ? (
    <div
      id={id}
      tabIndex={-1}
      role="group"
      aria-label="Thread voice call"
      className="mx-3 mb-2 flex max-h-44 flex-col gap-2 overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm outline-none sm:mx-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          dismissFeedback();
        }
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          {checking ? (
            <p>Checking voice settings…</p>
          ) : !grantId ? (
            <div role="alert">
              Voice input is off. Choose a “Transcribe with” option in{" "}
              <Link
                className="underline"
                to="/settings/voice"
                hash="voice-transcription-destination"
              >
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
          ) : null}
          {ready && error && <p role="alert">{error}</p>}
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close voice call"
          onClick={dismissFeedback}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  ) : showActiveDetails ? (
    <div className="mx-3 mb-2 flex max-h-36 flex-col gap-1.5 overflow-y-auto rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-sm sm:mx-4">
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
    </div>
  ) : null;

  return (
    <>
      {status ? (
        <div
          id={id}
          ref={surface}
          tabIndex={-1}
          role="group"
          aria-label="Thread voice call"
          className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 rounded-(--control-radius) border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
          <div
            role="status"
            className="inline-flex shrink-0 items-center gap-1.5 px-1 font-medium text-foreground"
          >
            {state?.phase === "Speaking" ? (
              <Volume2Icon className="size-3.5 text-primary" aria-hidden />
            ) : state?.phase === "Listening" ? (
              state.hasSpeech ? (
                <AudioLinesIcon className="size-3.5 text-primary" aria-hidden />
              ) : (
                <MicIcon className="size-3.5 text-primary" aria-hidden />
              )
            ) : (
              <Spinner size="sm" />
            )}
            <span>{state?.phase ?? "Starting"}</span>
          </div>
          {state?.retry ? (
            <Button size="xs" onClick={() => active.current?.call.retry()}>
              <RotateCcwIcon />
              Retry locally
            </Button>
          ) : state ? (
            interrupt ? (
              <Button size="xs" onClick={() => active.current?.call.interrupt()}>
                <MicIcon />
                Interrupt
              </Button>
            ) : (
              <Button
                size="xs"
                disabled={!state.hasSpeech}
                onClick={() => active.current?.call.yourTurn()}
              >
                <SendIcon />
                Your Turn
              </Button>
            )
          ) : null}
          <Button variant="ghost-destructive" size="xs" onClick={() => hangUp()}>
            <PhoneOffIcon />
            Hang up
          </Button>
        </div>
      ) : (
        <SharedTooltipTrigger
          label="Voice call — talk hands-free and hear replies"
          render={
            <ComposerControl
              ref={trigger}
              className="border-primary/20 bg-primary/10 px-1.5 text-primary hover:bg-primary/20 hover:text-primary"
              aria-label="Voice call in this thread"
              aria-expanded={showBlockedOrError || undefined}
              aria-controls={showBlockedOrError ? id : undefined}
              onClick={() => void handleLaunchClick()}
            />
          }
        >
          <ComposerControlIcon icon={PhoneIcon} className="text-current" />
        </SharedTooltipTrigger>
      )}
      {panelHost?.current ? createPortal(secondaryPanel, panelHost.current) : secondaryPanel}
    </>
  );
}
