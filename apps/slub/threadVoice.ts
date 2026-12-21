import * as Schema from "effect/Schema";
import { looksIncompleteThought } from "./voiceDecisionContract";
export { looksIncompleteThought };

// The host owns permission, capture, the conversation and output. Only text crosses the
// conversation boundary. Cancelling observation must never stop an accepted agent turn.
export type ReplyPhase = "Queued" | "Thinking" | "Waiting for input";
export type VoicePhase = "Listening" | "Transcribing" | "Speaking" | ReplyPhase;
export type VoiceState = {
  phase: VoicePhase;
  hasSpeech: boolean;
  heard: string;
  retry: boolean;
  notice?: string;
  /** The chosen reply voice failed. Nothing else was played in its place. */
  voiceUnavailable?: boolean;
};

/** The reply voice could not speak. The message says why, for the person on the call. */
export class VoiceUnavailable extends Schema.TaggedError<VoiceUnavailable>()("VoiceUnavailable", {
  message: Schema.String,
}) {}

export type SpeechEvents = {
  /** The same signal that identifies this response in reply(). */
  observation: AbortSignal;
  /** A piece of the reply became audible. */
  started(text: string): void;
  /** Playback caught up with the reply, which may still be arriving. */
  paused(): void;
};

export type TurnReadiness = "ready" | "hold" | "unavailable";

export interface VoiceHost {
  allowed(): boolean;
  transcribe(pcm: Uint8Array, signal: AbortSignal): Promise<string>;
  /**
   * Optional read-ahead readiness check for auto-paused speech. Must have no side effects.
   * Called for early-pause transcripts (not continuous preview) and awaited before committing
   * an automatic turn. Returning "hold" retains the transcript so following words combine.
   */
  prepare?(text: string, signal: AbortSignal): Promise<TurnReadiness>;
  /**
   * Starts the turn and settles once it is accepted, even if observation is already cancelled.
   * The signal aborts on renewed speech (including before dispatch), interruption, or hang-up.
   * The pieces are speakable text in order, yielded as soon as each one is ready.
   */
  reply(
    text: string,
    signal: AbortSignal,
    phase: (value: ReplyPhase) => void,
  ): Promise<AsyncIterable<string>>;
  speak(pieces: AsyncIterable<string>, signal: AbortSignal, events: SpeechEvents): Promise<void>;
  update(state: VoiceState): void;
  preview?(text: string): void;
  fail(message: string): void;
}

// 16 kHz mono. Keep just 300 ms of pre-roll until there is sustained speech.
// A pause and the manual button both consume the same buffer synchronously.
export const FRAME_SAMPLES = 800;
const LEAD = 6;
// A 400 ms pause starts recognizing the whole thought so far, so the result is usually
// ready when the 1.25 s pause ends it. More speech discards that early pass.
const EARLY = 8;
const PAUSE = 25;
const CHUNK = 30 * 20;
const PREVIEW_INTERVAL = 2 * 20;
type Prepared = {
  text: string;
  result: Promise<TurnReadiness>;
  stop: AbortController;
};
type Early = {
  pcm: Uint8Array;
  result: Promise<string>;
  stop: AbortController;
  atPause: boolean;
  stale: boolean;
  settled: boolean;
  prepared?: Prepared;
};
type Segment = {
  pcm: Uint8Array;
  last: boolean;
  manual: boolean;
  continued: boolean;
  early?: Early;
};

class ReplyFailed extends Schema.TaggedError<ReplyFailed>()("ReplyFailed", {
  cause: Schema.Unknown,
}) {}
const isVoiceUnavailable = Schema.is(VoiceUnavailable);
const isReplyFailed = Schema.is(ReplyFailed);

async function* replyPieces(pieces: AsyncIterable<string>) {
  try {
    yield* pieces;
  } catch (cause) {
    throw new ReplyFailed({ cause });
  }
}

function words(text: string) {
  return (
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? ""
  );
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

// Unambiguous narration-only stop controls (never bare "stop", which stays eligible
// for urgent task stop when slow work is pending).
const NARRATION_STOP_CONTROL =
  /^(?:please )?(?:stop reading|stop talking|skip (?:that|the rest)|be quiet|that s enough)(?: please)?$/;
// Legacy resume phrases consumed only when narration was just interrupted (without replaying stale audio).
const NARRATION_CONTINUE_CONTROL =
  /^(?:please )?(?:continue|resume|go on|keep going|carry on|finish what you were saying)(?: please)?$/;

type CallResponse = {
  observation: AbortController;
  signal: AbortSignal;
  pieces: Promise<AsyncIterable<string>>;
  phase: ReplyPhase | "Listening";
  playback?: AbortController;
  heard: boolean;
};

export class VoiceCall {
  private phase: VoicePhase = "Listening";
  private heard = "";
  private speech = false;
  private frames: Float32Array[] = [];
  private voiced = 0;
  private quiet = 0;
  private noise = 0.002;
  private readonly lifetime = new AbortController();
  private readonly queue: Segment[] = [];
  private held = "";
  private processing = false;
  private failed = false;
  private pending: CallResponse | null = null;
  private interruptedNarration = false;
  private echo = "";
  private echoTail = 0;
  private early: Early | null = null;
  private activePrepare: AbortController | null = null;
  private drainingSegment: Segment | null = null;
  private voicedSinceChunk = false;
  private nextPreview = PREVIEW_INTERVAL;
  private tentative = "";

  constructor(private readonly host: VoiceHost) {}

  private hasActionableSpeech() {
    if (this.speech) return true;
    if (this.drainingSegment?.last && !this.drainingSegment.manual) return true;
    if (this.queue.some((segment) => segment.last && !segment.manual)) return true;
    return this.drainingSegment === null && !this.queue.length && !!this.held;
  }

  private publish(phase: VoicePhase, notice?: string, voiceUnavailable = false) {
    this.phase = phase;
    this.host.update({
      phase,
      hasSpeech: this.hasActionableSpeech(),
      heard: this.heard,
      retry: this.failed,
      ...(notice ? { notice } : {}),
      ...(voiceUnavailable ? { voiceUnavailable } : {}),
    });
  }

  private reset() {
    this.frames = [];
    this.voiced = this.quiet = 0;
    this.speech = false;
    this.voicedSinceChunk = false;
  }

  private abortPrepare() {
    this.activePrepare?.abort();
    this.activePrepare = null;
  }

  private dropEarly() {
    if (!this.early) return;
    this.early.prepared?.stop.abort();
    this.early.stop.abort();
    this.early.pcm.fill(0);
    this.early = null;
  }

  private thoughtWith(next: string) {
    const held = this.held;
    if (!held || !next) return held || next;
    // Keep genuine sentence boundaries. Remove only the spurious punctuation
    // the recognizer attached to a held fragment when more speech arrived.
    const head = looksIncompleteThought(held) ? held.replace(/[.?!]+$/, "") : held;
    return head + " " + next;
  }

  private showPreview(text = this.thoughtWith(this.tentative)) {
    this.host.preview?.(text);
  }

  private isEcho(text: string) {
    const spoken = words(text);
    if (!spoken || !this.echo) return false;
    // Never discard a short interruption just because the agent also said it.
    return (
      (spoken.includes(" ") && spoken === this.echo) ||
      (spoken.split(" ").length >= 4 && (" " + this.echo + " ").includes(" " + spoken + " "))
    );
  }

  private isLocalSpeechControl(text: string) {
    const spoken = words(text);
    if (!spoken) return false;
    if (NARRATION_STOP_CONTROL.test(spoken)) return true;
    return (
      this.interruptedNarration && (spoken === "stop" || NARRATION_CONTINUE_CONTROL.test(spoken))
    );
  }

  private startEarlyPrepare(early: Early, segmentText: string) {
    const prepare = this.host.prepare;
    if (!prepare) return;
    if (NARRATION_STOP_CONTROL.test(words(segmentText))) return;
    const candidate = this.thoughtWith(segmentText);
    if (!words(candidate) || this.isLocalSpeechControl(candidate)) return;
    const prepareStop = new AbortController();
    const signal = AbortSignal.any([this.lifetime.signal, early.stop.signal, prepareStop.signal]);
    let result: Promise<TurnReadiness>;
    try {
      result = Promise.resolve(prepare(candidate, signal));
    } catch (error) {
      result = Promise.reject(error);
    }
    void result.catch(() => undefined);
    early.prepared = { text: candidate, result, stop: prepareStop };
  }

  // Preview one segment at a time. A result can only finalize the segment if no
  // further speech arrived. On a short pause it also saves the final recognition pass
  // and optionally reads ahead via host.prepare without side effects.
  private startEarly(atPause: boolean) {
    if (this.processing || this.failed || this.queue.length) return;
    if (this.early && (!this.early.stale || (!atPause && !this.early.settled))) return;
    this.dropEarly();
    const stop = new AbortController();
    const pcm = this.pcm(this.frames);
    const result = this.host.transcribe(pcm, AbortSignal.any([this.lifetime.signal, stop.signal]));
    const early: Early = { pcm, result, stop, atPause, stale: false, settled: false };
    this.early = early;
    this.nextPreview = this.frames.length + PREVIEW_INTERVAL;
    void result.then(
      (text) => {
        early.settled = true;
        if (this.early !== early || stop.signal.aborted || !this.host.allowed()) return;
        const trimmed = text.trim();
        this.tentative = trimmed;
        this.showPreview();
        if (atPause && !this.processing && !this.queue.length && trimmed && !this.isEcho(trimmed)) {
          this.startEarlyPrepare(early, trimmed);
        }
      },
      () => {
        early.settled = true;
      },
    );
  }

  private pcm(frames: Float32Array[]) {
    const pcm = new Float32Array(frames.length * FRAME_SAMPLES);
    for (const [index, frame] of frames.entries()) pcm.set(frame, index * FRAME_SAMPLES);
    return new Uint8Array(pcm.buffer);
  }

  close() {
    this.lifetime.abort();
    this.abortPrepare();
    this.stopReply();
    this.dropEarly();
    this.reset();
    for (const segment of this.queue) {
      segment.pcm.fill(0);
      segment.early?.prepared?.stop.abort();
      segment.early?.pcm.fill(0);
    }
    this.queue.length = 0;
    this.held = "";
    this.drainingSegment = null;
    this.interruptedNarration = false;
    this.echo = this.heard = "";
    this.tentative = "";
    this.showPreview();
  }

  interrupt() {
    if (this.lifetime.signal.aborted || !this.pending) return;
    this.stopReply();
    this.showPreview();
    this.publish("Listening");
  }

  frame(pcm: Float32Array) {
    if (this.lifetime.signal.aborted) return;
    // Destination and focus changes also close the host. Check the grant here
    // before accepting speech, not on every 50 ms frame of room silence.
    if ((this.speech || this.voiced === 2) && !this.host.allowed()) {
      this.close();
      this.host.fail("Voice access changed. The call ended.");
      return;
    }
    if (this.phase !== "Speaking" && !this.speech && this.echoTail > 0 && --this.echoTail === 0)
      this.echo = "";
    let energy = 0;
    for (const sample of pcm) energy += sample * sample;
    const level = Math.sqrt(energy / pcm.length);
    const above = level > Math.max(0.009, 3 * this.noise);
    this.frames.push(pcm);
    if (!this.speech) {
      if (this.frames.length > LEAD) this.frames.shift();
      if (!above) this.noise += (level - this.noise) * 0.04;
      this.voiced = above ? this.voiced + 1 : 0;
      if (above) {
        // Stop current/queued/in-flight call audio, read-ahead prepare, and pre-dispatch
        // classification immediately on the first above-threshold frame while retaining
        // the >= 3-frame VAD threshold to accept a new utterance.
        const stopped = this.pending !== null;
        this.stopReply();
        this.abortPrepare();
        if (this.drainingSegment?.last && !this.drainingSegment.manual) {
          this.drainingSegment.continued = true;
        }
        if (stopped) {
          this.showPreview();
          this.publish("Listening");
        }
      }
      if (this.voiced < 3) return;
      this.speech = true;
      this.voicedSinceChunk = true;
      this.showPreview();
      this.publish("Listening");
      return;
    }
    this.quiet = above ? 0 : this.quiet + 1;
    if (above) {
      this.voicedSinceChunk = true;
      if (this.pending) this.stopReply();
      if (this.early?.atPause) this.dropEarly();
      else if (this.early) this.early.stale = true;
    }
    if (this.quiet >= PAUSE) this.enqueue(true, false);
    else if (this.frames.length >= CHUNK || (this.frames.length >= 20 * 20 && this.quiet === 5))
      this.enqueue(false, false);
    else if (this.quiet === EARLY && this.voicedSinceChunk) this.startEarly(true);
    else if (above && this.host.preview && this.frames.length >= this.nextPreview)
      this.startEarly(false);
  }

  yourTurn() {
    if (this.lifetime.signal.aborted) return;
    if (this.speech) {
      this.abortPrepare();
      this.enqueue(true, true);
      return;
    }
    if (this.drainingSegment && this.drainingSegment.last && !this.drainingSegment.manual) {
      this.drainingSegment.manual = true;
      this.abortPrepare();
      this.publish(this.phase);
      return;
    }
    const lastQueued = this.queue.at(-1);
    if (lastQueued && lastQueued.last && !lastQueued.manual) {
      lastQueued.manual = true;
      lastQueued.early?.prepared?.stop.abort();
      this.abortPrepare();
      this.publish(this.phase);
      return;
    }
    if (!!this.held && !this.processing && !this.queue.length) {
      this.abortPrepare();
      this.queue.push({ pcm: new Uint8Array(0), last: true, manual: true, continued: false });
      this.publish(this.failed ? "Listening" : "Transcribing");
      void this.drain();
    }
  }

  private enqueue(last: boolean, manual: boolean) {
    // Only trailing silence follows a surviving early pass, so its result stands for this segment.
    const early = this.early?.stale === false ? this.early : null;
    if (!early) this.dropEarly();
    else if (manual) early.prepared?.stop.abort();
    this.early = null;
    const pcm = this.pcm(this.frames);
    this.frames = [];
    this.voicedSinceChunk = false;
    this.nextPreview = PREVIEW_INTERVAL;
    this.queue.push({ pcm, last, manual, continued: false, ...(early ? { early } : {}) });
    if (last) {
      this.reset();
      this.publish(this.failed ? "Listening" : "Transcribing");
    }
    void this.drain();
  }

  retry() {
    if (!this.failed || this.lifetime.signal.aborted) return;
    this.failed = false;
    this.publish(this.speech ? "Listening" : "Transcribing");
    void this.drain();
  }

  private async evaluateAutoTurn(
    thought: string,
    segment: Segment,
    prepared: Prepared | undefined,
  ): Promise<TurnReadiness> {
    const prepare = this.host.prepare;
    if (!prepare) return looksIncompleteThought(thought) ? "hold" : "ready";
    const reuse =
      prepared && prepared.text === thought && !prepared.stop.signal.aborted ? prepared : null;
    if (!reuse) prepared?.stop.abort();
    const stop = reuse ? reuse.stop : new AbortController();
    const abortSignal = AbortSignal.any([this.lifetime.signal, stop.signal]);
    this.activePrepare = stop;
    try {
      const promise = reuse
        ? reuse.result
        : Promise.resolve().then(() => prepare(thought, abortSignal));
      // Race with abort so late-settling RPCs cannot block manual Your Turn or renewed speech.
      return await raceAbort(promise, abortSignal);
    } catch {
      if (
        this.lifetime.signal.aborted ||
        segment.manual ||
        segment.continued ||
        this.speech ||
        stop.signal.aborted
      ) {
        return "hold";
      }
      return "unavailable";
    } finally {
      if (this.activePrepare === stop) this.activePrepare = null;
    }
  }

  // One recognizer, in capture order. Completed chunks are immediately released.
  // A failure leaves the head and every continuation in RAM until retry or hang-up.
  private async drain() {
    if (this.processing || this.failed) return;
    this.processing = true;
    const { signal } = this.lifetime;
    try {
      while (this.queue.length) {
        const segment = this.queue[0]!;
        this.drainingSegment = segment;
        const early = segment.early;
        const prepared = early?.prepared;
        let text = "";
        try {
          if (early) {
            text = await early.result.catch(() => {
              early.pcm.fill(0);
              signal.throwIfAborted();
              if (!this.host.allowed()) return "";
              return this.host.transcribe(segment.pcm, signal);
            });
          } else if (segment.pcm.length) text = await this.host.transcribe(segment.pcm, signal);
          text = text.trim();
        } finally {
          early?.pcm.fill(0);
          delete segment.early;
        }
        if (signal.aborted) {
          prepared?.stop.abort();
          return;
        }
        if (!this.host.allowed()) {
          prepared?.stop.abort();
          this.close();
          this.host.fail("Voice access changed. The call ended.");
          return;
        }
        segment.pcm.fill(0);
        this.queue.shift();
        const hadHeld = !!this.held;
        const echo = Boolean(text) && !hadHeld && this.isEcho(text);
        if (segment.last && hadHeld && text && NARRATION_STOP_CONTROL.test(words(text))) {
          prepared?.stop.abort();
          this.drainingSegment = null;
          this.interruptedNarration = false;
          this.tentative = "";
          this.showPreview();
          if (!this.speech && !this.queue.length) this.publish("Listening");
          continue;
        }
        if (text && !echo) {
          this.held = this.thoughtWith(text);
        }
        this.tentative = "";
        if (!segment.last) {
          prepared?.stop.abort();
          this.showPreview();
          continue;
        }
        // Empty noise after a held fragment keeps the held transcript intact without re-sending.
        if (!segment.manual && hadHeld && !text) {
          prepared?.stop.abort();
          this.drainingSegment = null;
          this.showPreview();
          if (!this.speech && !this.queue.length) this.publish("Listening");
          continue;
        }
        // If renewed speech arrived while transcribing an auto-pause segment, retain
        // the transcript so the continuation combines into one turn.
        if (!segment.manual && (segment.continued || this.speech)) {
          prepared?.stop.abort();
          this.drainingSegment = null;
          this.showPreview();
          continue;
        }
        const thought = this.held;
        const spoken = words(thought);
        if (!spoken || echo) {
          prepared?.stop.abort();
          this.drainingSegment = null;
          this.held = "";
          this.showPreview();
          if (!this.speech && !this.queue.length) this.publish("Listening");
          continue;
        }
        if (this.isLocalSpeechControl(thought)) {
          prepared?.stop.abort();
          this.drainingSegment = null;
          this.interruptedNarration = false;
          this.held = "";
          this.heard = thought;
          this.echo = "";
          this.showPreview();
          if (!this.speech && !this.queue.length) this.publish("Listening");
          continue;
        }
        if (!segment.manual) {
          const readiness = await this.evaluateAutoTurn(thought, segment, prepared);
          if (signal.aborted) return;
          if (!this.host.allowed()) {
            this.close();
            this.host.fail("Voice access changed. The call ended.");
            return;
          }
          if (!segment.manual && (segment.continued || this.speech || readiness !== "ready")) {
            this.drainingSegment = null;
            this.showPreview();
            if (!this.speech && !this.queue.length) {
              this.publish(
                "Listening",
                readiness === "unavailable"
                  ? "The voice agent didn’t respond. Nothing was sent. Press Your Turn to retry."
                  : undefined,
              );
            }
            continue;
          }
        } else {
          prepared?.stop.abort();
        }
        this.drainingSegment = null;
        this.held = "";
        this.interruptedNarration = false;
        this.heard = thought;
        this.echo = "";
        const observe = !this.speech && !this.queue.length;
        if (observe) this.showPreview(thought);
        this.follow(
          (replySignal, phase) => this.host.reply(thought, replySignal, phase),
          observe,
          "Thinking",
        );
      }
    } catch {
      if (!signal.aborted) {
        this.failed = true;
        this.publish("Listening");
      }
    } finally {
      this.drainingSegment = null;
      this.processing = false;
    }
  }

  private stopReply(markInterrupted = true) {
    const current = this.pending;
    if (!current) return;
    this.pending = null;
    if (markInterrupted && current.heard) this.interruptedNarration = true;
    current.playback?.abort();
    current.observation.abort();
  }

  // An existing turn and one we just sent share the same playback lifecycle.
  follow(
    source: (
      signal: AbortSignal,
      phase: (value: ReplyPhase) => void,
    ) => Promise<AsyncIterable<string>>,
    observe = true,
    initialPhase: "Listening" | "Thinking" = "Listening",
  ) {
    if (this.lifetime.signal.aborted) return;
    const observation = new AbortController();
    const signal = AbortSignal.any([this.lifetime.signal, observation.signal]);
    const response: CallResponse = {
      observation,
      signal,
      phase: initialPhase,
      heard: false,
      pieces: Promise.resolve()
        .then(() =>
          source(signal, (value) => {
            response.phase = value;
            if (this.pending === response && this.phase !== "Speaking" && value !== this.phase)
              this.publish(value);
          }),
        )
        .then(replyPieces),
    };
    if (observe) {
      this.stopReply(false);
      void this.play(response);
    } else {
      // Unobserved turns (e.g. a manual Your Turn settling as the next utterance starts)
      // keep their signal live until dispatch settles, then abort observation without playback.
      void response.pieces
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => observation.abort());
    }
  }

  private async play(response: CallResponse) {
    this.pending = response;
    const playback = new AbortController();
    response.playback = playback;
    const signal = AbortSignal.any([response.observation.signal, playback.signal]);
    this.publish(response.phase);
    let heard = false;
    try {
      const pieces = await response.pieces;
      signal.throwIfAborted();
      if (this.pending !== response) return;
      this.showPreview();
      await this.host.speak(pieces, signal, {
        observation: response.signal,
        started: (piece) => {
          if (signal.aborted || this.pending !== response || !this.host.allowed()) return;
          this.echo = words(piece);
          response.heard = true;
          heard = true;
          this.echoTail = 14;
          this.publish("Speaking");
        },
        paused: () => {
          if (!signal.aborted && this.pending === response) this.publish(response.phase);
        },
      });
      signal.throwIfAborted();
      if (this.pending === response) {
        this.pending = null;
        this.publish("Listening");
      }
    } catch (error) {
      if (signal.aborted || this.pending !== response) return;
      this.showPreview();
      if (isVoiceUnavailable(error)) {
        this.publish("Listening", error.message, true);
      } else {
        const failedToPlay = error instanceof Error && error.name === "PlayFailed";
        this.publish(
          "Listening",
          isReplyFailed(error) || (!heard && !failedToPlay)
            ? "Could not confirm the reply. Check this thread before trying again."
            : "Could not play the reply. It’s still in this thread.",
        );
      }
    } finally {
      response.observation.abort();
      if (this.pending === response) this.pending = null;
    }
  }
}

// Only the call surface itself can own the shortcut. Descendant controls, editors,
// IME, held keys, shortcuts and portaled content keep their native behavior.
export function isYourTurnKey(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "repeat"
    | "isComposing"
    | "keyCode"
    | "defaultPrevented"
    | "altKey"
    | "ctrlKey"
    | "metaKey"
    | "shiftKey"
    | "target"
  >,
  surface: EventTarget,
) {
  return (
    event.key === "Enter" &&
    event.target === surface &&
    !event.repeat &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}
