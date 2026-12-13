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
};

export interface VoiceHost {
  allowed(): boolean;
  transcribe(pcm: Uint8Array, signal: AbortSignal): Promise<string>;
  reply(text: string, signal: AbortSignal, phase: (value: ReplyPhase) => void): Promise<string>;
  speak(text: string, signal: AbortSignal, started: () => void): Promise<void>;
  update(state: VoiceState): void;
  fail(message: string): void;
}

// 16 kHz mono. Keep just 300 ms of pre-roll until there is sustained speech.
// A pause and the manual button both consume the same buffer synchronously.
export const FRAME_SAMPLES = 800;
const LEAD = 6;
const PAUSE = 25;
const CHUNK = 30 * 20;
type Segment = { pcm: Uint8Array; last: boolean; automatic: boolean; echo: string };

function words(text: string) {
  return (
    text
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? ""
  );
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
  private pending: AbortController | null = null;
  private echo = "";
  private echoTail = 0;
  private continuing: ReturnType<typeof setTimeout> | undefined;
  private capturedEcho = "";
  private paused: PromiseWithResolvers<void> | undefined;

  constructor(private readonly host: VoiceHost) {}

  private publish(phase: VoicePhase, notice?: string) {
    this.phase = phase;
    this.host.update({
      phase,
      hasSpeech: this.speech || this.continuing !== undefined,
      heard: this.heard,
      retry: this.failed,
      ...(notice ? { notice } : {}),
    });
  }

  private reset() {
    this.frames = [];
    this.voiced = this.quiet = 0;
    this.speech = false;
  }

  close() {
    clearTimeout(this.continuing);
    this.continuing = undefined;
    this.lifetime.abort();
    this.resume();
    this.pending?.abort();
    this.reset();
    for (const segment of this.queue) segment.pcm.fill(0);
    this.queue.length = this.parts.length = 0;
    this.echo = this.capturedEcho = this.heard = "";
  }

  pause() {
    if (this.lifetime.signal.aborted || this.paused) return;
    this.paused = Promise.withResolvers<void>();
    this.interrupt();
  }

  resume() {
    this.paused?.resolve();
    this.paused = undefined;
  }

  interrupt() {
    if (this.lifetime.signal.aborted || !this.pending) return;
    this.pending.abort();
    this.pending = null;
    this.publish("Listening");
  }

  frame(pcm: Float32Array) {
    if (this.paused || this.lifetime.signal.aborted) return;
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
      clearTimeout(this.continuing);
      this.continuing = undefined;
      this.capturedEcho = this.echo;
      this.pending?.abort();
      this.pending = null;
      this.speech = true;
      this.publish("Listening");
      return;
    }
    this.quiet = above ? 0 : this.quiet + 1;
    if (this.quiet >= PAUSE) this.enqueue(true, true);
    else if (this.frames.length >= CHUNK || (this.frames.length >= 20 * 20 && this.quiet === 5))
      this.enqueue(false);
  }

  yourTurn() {
    if (this.lifetime.signal.aborted || (!this.speech && this.continuing === undefined)) return;
    if (!this.speech) this.frames = [];
    clearTimeout(this.continuing);
    this.continuing = undefined;
    this.enqueue(true);
  }

  private enqueue(last: boolean, automatic = false) {
    const pcm = new Float32Array(this.frames.length * FRAME_SAMPLES);
    for (const [index, frame] of this.frames.entries()) pcm.set(frame, index * FRAME_SAMPLES);
    this.frames = [];
    this.queue.push({ pcm: new Uint8Array(pcm.buffer), last, automatic, echo: this.capturedEcho });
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
        const text = segment.pcm.length
          ? (await this.host.transcribe(segment.pcm, signal)).trim()
          : "";
        // An interruption can land between recognition and enqueue. Keep the
        // result in memory until explicit resume without another upload.
        while (this.paused) await this.paused.promise;
        if (signal.aborted) return;
        if (!this.host.allowed()) {
          this.close();
          this.host.fail("Voice access changed. The call ended.");
          return;
        }
        segment.pcm.fill(0);
        this.queue.shift();
        if (text) this.parts.push(text);
        if (!segment.last) continue;
        const thought = this.parts.join(" ");
        const spoken = words(thought);
        // Give a hanging clause room to continue. A manual handoff bypasses
        // this grace period and never transcribes the same audio twice.
        if (
          segment.automatic &&
          /\b(?:and|but|because|or|so|then|if|when|could|should|would|actually|instead of|i mean|i think|i want to|let me think)$/u.test(
            spoken,
          )
        ) {
          if (!this.speech && !this.queue.length) {
            this.continuing = setTimeout(() => this.yourTurn(), 2200);
            this.publish("Listening");
          }
          continue;
        }
        this.parts.length = 0;
        // Never discard a short interruption just because the agent also said it.
        const echo =
          (spoken.includes(" ") && spoken === segment.echo) ||
          (spoken.split(" ").length >= 4 &&
            (" " + segment.echo + " ").includes(" " + spoken + " "));
        if (!spoken || echo) {
          if (!this.speech && !this.queue.length)
            this.publish("Listening", "No clear speech. Nothing sent.");
          continue;
        }
        this.heard = thought;
        this.echo = "";
        const observe = !this.speech && !this.queue.length;
        const turn = new AbortController();
        if (observe) {
          this.pending = turn;
          this.publish("Thinking");
        }
        void this.respond(thought, turn.signal);
        if (!observe) turn.abort();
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

  private async respond(text: string, signal: AbortSignal) {
    let failure = "Could not confirm the reply. Check this thread before trying again.";
    try {
      const reply = await this.host.reply(text, signal, (phase) => {
        if (!signal.aborted && phase !== this.phase) this.publish(phase);
      });
      signal.throwIfAborted();
      if (reply && this.host.allowed()) {
        failure = "Could not play the reply. It’s still in this thread.";
        await this.host.speak(reply, signal, () => {
          if (signal.aborted) return;
          this.echo = words(reply);
          this.echoTail = 14;
          this.publish("Speaking");
        });
        signal.throwIfAborted();
      }
      this.publish("Listening");
    } catch {
      if (!signal.aborted) this.publish("Listening", failure);
    } finally {
      if (this.pending?.signal === signal) this.pending = null;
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
