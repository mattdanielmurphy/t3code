import * as Schema from "effect/Schema";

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
  /** Unlike playback, observation survives a temporary interruption. */
  observation: AbortSignal;
  /** A piece of the reply became audible. */
  started(text: string): void;
  /** Playback caught up with the reply, which may still be arriving. */
  paused(): void;
};

export interface VoiceHost {
  allowed(): boolean;
  transcribe(pcm: Uint8Array, signal: AbortSignal): Promise<string>;
  /**
   * Starts the turn and settles once it is accepted, even if observation is already cancelled.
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
type Early = {
  pcm: Uint8Array;
  result: Promise<string>;
  stop: AbortController;
  atPause: boolean;
  stale: boolean;
  settled: boolean;
};
type Segment = { pcm: Uint8Array; last: boolean; early?: Early };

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

type CallResponse = {
  observation: AbortController;
  pieces: Promise<AsyncIterable<string>>;
  phase: ReplyPhase | "Listening";
  playback?: AbortController;
};

// Only return to a previous answer for an aside or an explicit request to continue.
// Corrections, a change of task and requests to stop supersede the old narration.
function interruptionIntent(text: string) {
  if (
    /^(?:please )?(?:stop|stop reading|stop talking|skip (?:that|the rest)|be quiet|that s enough)(?: please)?$/.test(
      text,
    )
  )
    return "stop";
  if (
    /^(?:please )?(?:continue|resume|go on|keep going|carry on|finish what you were saying)(?: please)?$/.test(
      text,
    )
  )
    return "continue";
  if (
    /\b(?:stop|skip|instead|never mind|nevermind|forget that|different topic|change (?:the )?subject|don t (?:continue|resume|finish))\b/.test(
      text,
    )
  )
    return "replace";
  if (/\b(?:then continue|then resume|then go on|finish what you were saying)\b/.test(text))
    return "aside";
  if (
    /^(?:can|could|would|will) you (?:please )?(?:change|add|remove|delete|make|fix|switch|start|do)\b/.test(
      text,
    )
  )
    return "replace";
  const question =
    /^(?:(?:wait|sorry|hey|ok|okay|but|and|so|quick question|hang on|hold on) )*(?:who|what|when|where|why|how|which|is|are|was|were|do|does|did|can|could|would|will|has|have|explain|clarify|tell me more)\b/;
  return question.test(text) ? "aside" : "replace";
}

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
  private readonly parts: string[] = [];
  private processing = false;
  private failed = false;
  private pending: CallResponse | null = null;
  private readonly paused: CallResponse[] = [];
  private echo = "";
  private echoTail = 0;
  private early: Early | null = null;
  private voicedSinceChunk = false;
  private nextPreview = PREVIEW_INTERVAL;
  private tentative = "";

  constructor(private readonly host: VoiceHost) {}

  private publish(phase: VoicePhase, notice?: string, voiceUnavailable = false) {
    this.phase = phase;
    this.host.update({
      phase,
      hasSpeech: this.speech,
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

  private dropEarly() {
    if (!this.early) return;
    this.early.stop.abort();
    this.early.pcm.fill(0);
    this.early = null;
  }

  private showPreview(text = [...this.parts, this.tentative].filter(Boolean).join(" ")) {
    this.host.preview?.(text);
  }

  // Preview one segment at a time. A result can only finalize the segment if no
  // further speech arrived. On a short pause it also saves the final recognition pass.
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
        this.tentative = text.trim();
        this.showPreview();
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
    this.discardPaused();
    this.pending?.observation.abort();
    this.pending = null;
    this.dropEarly();
    this.reset();
    for (const segment of this.queue) {
      segment.pcm.fill(0);
      segment.early?.pcm.fill(0);
    }
    this.queue.length = this.parts.length = 0;
    this.echo = this.heard = "";
    this.tentative = "";
    this.showPreview();
  }

  interrupt() {
    if (this.lifetime.signal.aborted || !this.pending) return;
    const speaking = this.phase === "Speaking";
    this.pauseReply();
    if (!speaking) this.discardPaused();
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
      if (this.voiced < 3) return;
      // Barge in before transcription, leaving earlier input and accepted work intact.
      this.pauseReply();
      this.speech = true;
      this.voicedSinceChunk = true;
      this.showPreview();
      this.publish("Listening");
      return;
    }
    this.quiet = above ? 0 : this.quiet + 1;
    if (above) {
      this.voicedSinceChunk = true;
      if (this.early?.atPause) this.dropEarly();
      else if (this.early) this.early.stale = true;
    }
    if (this.quiet >= PAUSE) this.yourTurn();
    else if (this.frames.length >= CHUNK || (this.frames.length >= 20 * 20 && this.quiet === 5))
      this.enqueue(false);
    else if (this.quiet === EARLY && this.voicedSinceChunk) this.startEarly(true);
    else if (above && this.host.preview && this.frames.length >= this.nextPreview)
      this.startEarly(false);
  }

  yourTurn() {
    if (this.lifetime.signal.aborted || !this.speech) return;
    this.enqueue(true);
  }

  private enqueue(last: boolean) {
    // Only trailing silence follows a surviving early pass, so its result stands for this segment.
    const early = this.early?.stale === false ? this.early : null;
    if (!early) this.dropEarly();
    this.early = null;
    const pcm = this.pcm(this.frames);
    this.frames = [];
    this.voicedSinceChunk = false;
    this.nextPreview = PREVIEW_INTERVAL;
    this.queue.push({ pcm, last, ...(early ? { early } : {}) });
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

  // One recognizer, in capture order. Completed chunks are immediately released.
  // A failure leaves the head and every continuation in RAM until retry or hang-up.
  private async drain() {
    if (this.processing || this.failed) return;
    this.processing = true;
    const { signal } = this.lifetime;
    try {
      while (this.queue.length) {
        const segment = this.queue[0]!;
        const early = segment.early;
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
        if (signal.aborted) return;
        if (!this.host.allowed()) {
          this.close();
          this.host.fail("Voice access changed. The call ended.");
          return;
        }
        segment.pcm.fill(0);
        this.queue.shift();
        if (text) this.parts.push(text);
        this.tentative = "";
        if (!segment.last) {
          this.showPreview();
          continue;
        }
        const thought = this.parts.splice(0).join(" ");
        const spoken = words(thought);
        // Never discard a short interruption just because the agent also said it.
        const echo =
          (spoken.includes(" ") && spoken === this.echo) ||
          (spoken.split(" ").length >= 4 && (" " + this.echo + " ").includes(" " + spoken + " "));
        if (!spoken || echo) {
          this.showPreview();
          if (!this.speech && !this.queue.length) this.resume();
          continue;
        }
        this.heard = thought;
        this.echo = "";
        const observe = !this.speech && !this.queue.length;
        if (this.paused.length) {
          const intent = interruptionIntent(spoken);
          if (intent === "stop" || intent === "replace") this.discardPaused();
          if (intent === "continue" || intent === "stop") {
            this.showPreview();
            if (observe) this.resume();
            continue;
          }
        }
        if (observe) this.showPreview(thought);
        this.follow(
          (signal, phase) => this.host.reply(thought, signal, phase),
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
      this.processing = false;
    }
  }

  private pauseReply() {
    if (!this.pending) return;
    this.pending.playback?.abort();
    this.paused.push(this.pending);
    this.pending = null;
  }

  private discardPaused() {
    for (const response of this.paused.splice(0)) response.observation.abort();
  }

  private resume() {
    const response = this.paused.pop();
    if (response) void this.play(response);
    else this.publish("Listening");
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
    const response: CallResponse = {
      observation,
      phase: initialPhase,
      pieces: Promise.resolve()
        .then(() =>
          source(observation.signal, (value) => {
            response.phase = value;
            if (this.pending === response && this.phase !== "Speaking" && value !== this.phase)
              this.publish(value);
          }),
        )
        .then(replyPieces),
    };
    if (observe) void this.play(response);
    else {
      observation.abort();
      void response.pieces.catch(() => undefined);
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
      this.showPreview();
      await this.host.speak(pieces, signal, {
        observation: response.observation.signal,
        started: (piece) => {
          if (signal.aborted || !this.host.allowed()) return;
          this.echo = words(piece);
          heard = true;
          this.echoTail = 14;
          this.publish("Speaking");
        },
        paused: () => {
          if (!signal.aborted) this.publish(response.phase);
        },
      });
      signal.throwIfAborted();
      this.pending = null;
      this.resume();
    } catch (error) {
      if (signal.aborted) return;
      this.showPreview();
      this.discardPaused();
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
      if (!playback.signal.aborted) {
        response.observation.abort();
        if (this.pending === response) this.pending = null;
      }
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
