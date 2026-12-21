// Latency harness for the Mac thread call, driven through the phone button the user clicks.
// Timed fixtures reuse decoupled recognition, generation and synthesis delays from the
// previous baseline. Playback is simulated, with output also decoded and rendered offline.
import { EnvironmentId, ThreadId, VoiceTranscriptionDestination } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "../../web/src/index.css";
import { render } from "../../web/test/render";
import { chooseAudioDestination } from "../../web/src/speech/voiceConsent";
import { ThreadVoiceButton } from "../ThreadVoiceButton";
import { playCallBuffer } from "../threadVoiceAudio";

// Fixture timings inherited from the baseline for local recognition, dispatch, and Speechify.
const RECOGNITION_MS = 600;
const DISPATCH_MS = 55;
const speechifyMs = (text: string) => 400 + 2 * text.length;
const PLAYBACK_MS_PER_CHAR = 12;

type Shape = {
  name: string;
  // [ms after the turn starts, text so far, still streaming]
  updates: Array<[number, string, boolean]>;
  // Extra assistant messages (commentary first, answer last) for tool work.
  answer?: [number, string];
  done: number;
};
const sentence = (n: number) =>
  `Sentence ${n} explains one part of the change in plain words for the call.`;
const SHAPES: Shape[] = [
  // The real turn: first words 1.82 s after the run started, complete at 2.09 s, run 2.20 s.
  { name: "short (real turn)", updates: [[2090, "Got it, that works.", false]], done: 2200 },
  {
    name: "two paragraphs",
    updates: [
      [1800, `${sentence(1)} ${sentence(2)}\n\n`, true],
      [3600, `${sentence(1)} ${sentence(2)}\n\n${sentence(3)}`, false],
    ],
    done: 3700,
  },
  {
    name: "tool work",
    updates: [[1800, "I’ll check the build log first.", false]],
    answer: [12_000, `The build failed on a missing import. ${sentence(4)}`],
    done: 12_100,
  },
  {
    name: "slow first words",
    updates: [[5300, "Yes, the call uses Speechify now.", false]],
    done: 5400,
  },
  { name: "short", updates: [[2090, "Done. Anything else?", false]], done: 2200 },
  {
    name: "long reply, interrupted",
    updates: [[2000, [1, 2, 3, 4, 5].map(sentence).join(" "), false]],
    done: 2100,
  },
  { name: "barge-in turn", updates: [[2090, "Okay, stopping there.", false]], done: 2200 },
  { name: "after reconnect", updates: [[2090, "Back again, still here.", false]], done: 2200 },
];

const mock = vi.hoisted(() => ({
  // Stable identities: a new connection or environment ends a running call by design.
  open: vi.fn(),
  send: vi.fn(),
  status: vi.fn(),
  transcribe: vi.fn(),
  synth: vi.fn(),
  listeners: new Set<() => void>(),
  projection: null as unknown,
  session: { state: { phase: "idle" } },
  environment: {
    label: "mac",
    serverConfig: {
      environment: { capabilities: { voiceTranscription: true } },
    },
  },
  connection: {
    httpBaseUrl: "http://127.0.0.1",
    environmentId: "mac",
    target: { _tag: "PrimaryConnectionTarget" },
  },
}));
vi.mock("../voiceDecisionClient", () => ({
  decideVoiceTurn: async () => ({ action: "thread", answer: "" }),
}));
vi.mock("../threadVoiceAudio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../threadVoiceAudio")>()),
  openCallAudio: mock.open,
}));
vi.mock("../../web/src/hooks/useSettings", () => ({
  getClientSettings: () => ({}),
  useClientSettingsHydrated: () => true,
}));
vi.mock("../../web/src/readAloud", () => ({
  stopReadAloud: () => {},
  suppressReadAloud: () => () => {},
}));
vi.mock("../../web/src/speech/appleSpeech", () => ({ useAppleSpeechLocales: () => ["en-US"] }));
vi.mock("../../web/src/speech/voiceInputSession", () => ({
  useRetainedVoiceInputSession: () => mock.session,
  useVoiceInputSessionSnapshot: () => mock.session,
}));
vi.mock("../../web/src/speech/runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: Effect.runPromise,
}));
vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: mock.status,
  transcribeEnvironmentPcm: mock.transcribe,
  synthesizeSpeech: mock.synth,
}));
vi.mock("../../web/src/state/environments", () => ({
  usePrimaryEnvironmentId: () => "mac",
  useEnvironment: () => mock.environment,
}));
vi.mock("../../web/src/state/session", async (original) => ({
  ...(await original<typeof import("../../web/src/state/session")>()),
  useEnvironmentScope: () => true,
  usePreparedConnection: () => Option.some(mock.connection),
}));
vi.mock("../../web/src/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mock.send,
}));
vi.mock("../../web/src/state/threads", () => ({
  environmentThreadDetails: { threadAtom: () => "thread" },
  threadEnvironment: { startTurn: {} },
}));
vi.mock("../../web/src/rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: () => (mock.projection ? { projection: mock.projection } : undefined),
    subscribe: (_atom: unknown, listener: () => void) => {
      mock.listeners.add(listener);
      return () => mock.listeners.delete(listener);
    },
  },
}));

const button = (name: string) => page.getByRole("button", { name, exact: true });
const panelText = () =>
  page.getByRole("group", { name: "Thread voice call" }).query()?.textContent ?? "";
const decodeDestination = Schema.decodeUnknownSync(VoiceTranscriptionDestination);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Turn = {
  shape: Shape;
  speechStart?: number;
  end: number;
  recognitionStart?: number;
  recognitionEnd?: number;
  send?: number;
  firstText?: number;
  firstSynth?: number;
  acknowledgement?: number;
  audio?: number;
  answerAudio?: number;
  engine?: string;
  stopped?: number;
  firstSample?: number;
};
const turns: Turn[] = [];
let current: Turn | undefined;
const runs: Array<{ id: string; threadId: string; userMessageId: string; status: string }> = [];
const items: Array<Record<string, unknown>> = [];

function publish() {
  mock.projection = { thread: { id: "chosen" }, runs: [...runs], turnItems: [...items] };
  for (const listener of mock.listeners) listener();
}

function heard(turn: Turn | undefined) {
  return async (text: string, signal: AbortSignal, started: () => void) => {
    if (turn) {
      if (text === "Got it.") turn.acknowledgement ??= performance.now();
      else turn.audio ??= performance.now();
      if (text.includes("missing import")) turn.answerAudio ??= performance.now();
    }
    started();
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const abort = () => {
        clearTimeout(timer);
        if (turn) turn.stopped = performance.now();
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, text.length * PLAYBACK_MS_PER_CHAR);
      signal.addEventListener("abort", abort, { once: true });
    });
  };
}

function syntheticAudio() {
  const samples = 2048;
  const wav = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(wav);
  const put = (offset: number, label: string) =>
    new Uint8Array(wav).set(new TextEncoder().encode(label), offset);
  put(0, "RIFF");
  view.setUint32(4, wav.byteLength - 8, true);
  put(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++)
    view.setInt16(44 + i * 2, i < 32 ? 0 : Math.sin(i * 0.2) * 2048, true);
  return wav;
}

beforeEach(() => {
  vi.stubGlobal("desktopBridge", {});
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  mock.status.mockReturnValue(Effect.succeed({ supported: true, state: "ready" }));
  mock.transcribe.mockImplementation(() => {
    const turn = current;
    if (turn) turn.recognitionStart ??= performance.now();
    return Effect.sleep(RECOGNITION_MS).pipe(
      Effect.map(() => {
        if (turn) turn.recognitionEnd = performance.now();
        return { text: `Request for ${turn?.shape.name ?? "turn"}` };
      }),
    );
  });
  mock.synth.mockImplementation((_prepared: unknown, text: string) => {
    if (current && text !== "Got it.") current.firstSynth ??= performance.now();
    return Effect.sleep(speechifyMs(text)).pipe(Effect.map(() => new TextEncoder().encode(text)));
  });
  mock.open.mockImplementation(async () => ({
    decode: async (bytes: Uint8Array) => {
      const turn = current!;
      const text = new TextDecoder().decode(bytes);
      const context = new OfflineAudioContext(1, 4096, 16_000);
      const buffer = await context.decodeAudioData(syntheticAudio());
      const playing = playCallBuffer(context, buffer, new AbortController().signal, () => {});
      const [rendered] = await Promise.all([context.startRendering(), playing]);
      const firstSample = rendered
        .getChannelData(0)
        .findIndex((sample) => Math.abs(sample) > 0.001);
      expect(firstSample).toBeGreaterThanOrEqual(0);
      return { text, turn, firstSample };
    },
    play: (
      buffer: { text: string; turn: Turn; firstSample: number },
      signal: AbortSignal,
      started: () => void,
    ) => {
      buffer.turn.engine = "Speechify (mock)";
      buffer.turn.firstSample ??= buffer.firstSample;
      return heard(buffer.turn)(buffer.text, signal, started);
    },
  }));
  mock.send.mockImplementation(async ({ input }) => {
    await wait(DISPATCH_MS);
    const turn = current!;
    turn.send = performance.now() - DISPATCH_MS;
    const id = `run${runs.length}`;
    runs.push({
      id,
      threadId: "chosen",
      userMessageId: input.message.messageId,
      status: "running",
    });
    publish();
    const at = turn.send;
    const update = (text: string, streaming: boolean, messageId: string) => {
      turn.firstText ??= performance.now();
      const index = items.findIndex((item) => item.messageId === messageId);
      const phase = turn.shape.answer && messageId.endsWith("-a") ? "commentary" : "final_answer";
      const item = { type: "assistant_message", runId: id, messageId, text, streaming, phase };
      if (index === -1) items.push(item);
      else items[index] = item;
      publish();
    };
    for (const [delay, text, streaming] of turn.shape.updates)
      setTimeout(() => update(text, streaming, `${id}-a`), at + delay - performance.now());
    if (turn.shape.answer) {
      const [delay, text] = turn.shape.answer;
      setTimeout(() => update(text, false, `${id}-b`), at + delay - performance.now());
    }
    setTimeout(
      () => {
        runs.find((run) => run.id === id)!.status = "completed";
        publish();
      },
      at + turn.shape.done - performance.now(),
    );
    return { _tag: "Success" };
  });
  chooseAudioDestination(
    decodeDestination({
      kind: "cloud",
      environmentId: "mac",
      provider: "groq",
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("measures synthetic speech to rendered reply audio across eight turns, a barge-in and a reconnect", async () => {
  await using _screen = await render(
    <ThreadVoiceButton
      environmentId={EnvironmentId.make("work")}
      threadId={ThreadId.make("chosen")}
      title="Latency"
      runtimeMode="approval-required"
      interactionMode="default"
    />,
  );
  // Real-time 50 ms microphone frames: speech while `voicing`, room tone otherwise.
  let voicing = false;
  let frame: ((pcm: Float32Array) => void) | undefined;
  let nextFrame = performance.now() + 50;
  const flushFrames = () => {
    const now = performance.now();
    while (nextFrame <= now) {
      frame?.(new Float32Array(800).fill(voicing ? 0.05 : 0.0005));
      nextFrame += 50;
    }
  };
  // Capture frames come from an audio clock. Preserve their cadence if the browser timer runs late.
  const clock = setInterval(flushFrames, 25);
  const startCall = async () => {
    await button("Voice call in this thread").click();
    await expect.poll(() => mock.open.mock.calls.length).toBeGreaterThan(turns.length ? 1 : 0);
    frame = mock.open.mock.calls.at(-1)![1];
  };
  const speak = async (turn: Turn) => {
    flushFrames();
    turn.speechStart = performance.now();
    voicing = true;
    await wait(1000);
    flushFrames();
    voicing = false;
    turn.end = performance.now();
  };
  try {
    await startCall();
    for (const [index, shape] of SHAPES.entries()) {
      if (shape.name === "after reconnect") {
        await button("Hang up").click();
        frame = undefined;
        await startCall();
      }
      const turn: Turn = { shape, end: 0 };
      if (shape.name === "barge-in turn") {
        // Talk over the long reply: playback must stop and this becomes the next turn.
        const interrupted = turns.at(-1)!;
        await expect.poll(() => interrupted.audio, { timeout: 15_000 }).toBeDefined();
        await wait(800);
        current = turn;
        await speak(turn);
      } else {
        current = turn;
        await speak(turn);
      }
      turns.push(turn);
      await expect.poll(() => turn.audio, { timeout: 30_000, interval: 10 }).toBeDefined();
      if (shape.answer)
        await expect.poll(() => turn.answerAudio, { timeout: 30_000, interval: 20 }).toBeDefined();
      if (shape.name !== "long reply, interrupted") {
        const before = index;
        await expect
          .poll(() => turns[before]!.audio !== undefined && panelText().includes("Listening"), {
            timeout: 30_000,
          })
          .toBe(true);
        await wait(300);
      }
    }
  } finally {
    clearInterval(clock);
  }
  const ms = (from?: number, to?: number) =>
    from === undefined || to === undefined ? null : Math.round(to - from);
  for (const [index, turn] of turns.entries()) {
    const previous = turns[index - 1];
    console.log(
      "LATENCY " +
        JSON.stringify({
          turn: index + 1,
          shape: turn.shape.name,
          engine: turn.engine ?? null,
          endOfSpeechToAcknowledgement: ms(turn.end, turn.acknowledgement),
          endOfSpeechToSubstantiveAudio: ms(turn.end, turn.audio),
          recognitionStartedAfter: ms(turn.end, turn.recognitionStart),
          recognitionDuration: ms(turn.recognitionStart, turn.recognitionEnd),
          firstRenderedSample: turn.firstSample,
          recognitionAfterEndOfSpeech: ms(turn.end, turn.recognitionEnd),
          endOfSpeechToSend: ms(turn.end, turn.send),
          firstTextAfterSend: ms(turn.send, turn.firstText),
          synthesisToAudio: ms(turn.firstSynth, turn.audio),
          textToAudio: ms(turn.firstText, turn.audio),
          finalAnswerAudio: ms(turn.end, turn.answerAudio),
          ...(turn.shape.name === "barge-in turn" && previous
            ? { bargeInToSilence: ms(turn.speechStart, previous.stopped) }
            : {}),
        }),
    );
  }
  expect(turns).toHaveLength(SHAPES.length);
  for (const turn of turns) {
    expect(turn.acknowledgement!).toBeGreaterThan(turn.send!);
    expect(turn.acknowledgement!).toBeLessThan(turn.audio!);
  }
  expect(mock.send).toHaveBeenCalledTimes(SHAPES.length);
  expect(mock.open).toHaveBeenCalledTimes(2);
  expect(turns.every((turn) => turn.engine === "Speechify (mock)" && turn.firstSample === 32)).toBe(
    true,
  );
  expect(turns[2]!.audio! - turns[2]!.end).toBeLessThan(6000);
  expect(turns[5]!.stopped).toBeDefined();
  expect(turns[5]!.stopped! - turns[6]!.speechStart!).toBeLessThan(300);
}, 180_000);
