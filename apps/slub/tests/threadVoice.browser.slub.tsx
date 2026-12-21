import {
  AuthSettingsWriteScope,
  EnvironmentId,
  ThreadId,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "../../web/src/index.css";
import { act, render } from "../../web/test/render";
import { chooseAudioDestination } from "../../web/src/speech/voiceConsent";
import { ThreadVoiceButton } from "../ThreadVoiceButton";

const mock = vi.hoisted(() => ({
  open: vi.fn(),
  send: vi.fn(),
  watch: vi.fn(),
  get: vi.fn(),
  unwatch: vi.fn(),
  subscribe: vi.fn(),
  mac: {
    httpBaseUrl: "http://127.0.0.1",
    environmentId: "mac",
    target: { _tag: "PrimaryConnectionTarget" },
  },
  remote: { httpBaseUrl: "https://example.invalid", environmentId: "work" },
  session: { state: { phase: "idle" } },
  operate: true,
  manage: true,
  supported: true,
  status: vi.fn(),
  download: vi.fn(),
  transcribe: vi.fn(),
  cloud: vi.fn(),
  synth: vi.fn(),
  decide: vi.fn(),
}));
vi.mock("../voiceDecisionClient", () => ({
  decideVoiceTurn: (...args: unknown[]) => mock.decide(...args),
}));
vi.mock("../threadVoiceAudio", () => ({ openCallAudio: mock.open }));
vi.mock("../../web/src/hooks/useSettings", () => ({
  getClientSettings: () => ({}),
  useClientSettingsHydrated: () => true,
}));
vi.mock("../../web/src/readAloud", () => ({ stopReadAloud: () => {}, suppressReadAloud: () => () => {} }));
vi.mock("../../web/src/speech/appleSpeech", () => ({ useAppleSpeechLocales: () => ["en-US"] }));
vi.mock("../../web/src/speech/voiceInputSession", () => ({
  useRetainedVoiceInputSession: (input: { prepared: unknown; onDevice?: boolean }) =>
    input.prepared || input.onDevice ? mock.session : null,
  useVoiceInputSessionSnapshot: () => mock.session,
}));
vi.mock("../../web/src/speech/runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: Effect.runPromise,
}));
vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: mock.status,
  downloadEnvironmentSpeechModel: mock.download,
  transcribeEnvironmentPcm: mock.transcribe,
  transcribeCloudPcm: mock.cloud,
  synthesizeSpeech: mock.synth,
}));
vi.mock("../../web/src/state/environments", () => ({
  usePrimaryEnvironmentId: () => "mac",
  useEnvironment: (id: string | null) =>
    id && {
      label: id,
      serverConfig: {
        environment: {
          capabilities: {
            voiceTranscription: mock.supported,
            cloudVoiceTranscription: true,
          },
        },
      },
    },
}));
vi.mock("../../web/src/state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../web/src/state/session")>()),
  useEnvironmentScope: (_id: string, scope: string) =>
    scope === AuthSettingsWriteScope ? mock.manage : mock.operate,
  usePreparedConnection: (id: string | null) =>
    id === "mac" ? Option.some(mock.mac) : id === "work" ? Option.some(mock.remote) : Option.none(),
}));
vi.mock("../../web/src/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mock.send,
}));
vi.mock("../../web/src/state/threads", () => ({
  environmentThreadDetails: { threadAtom: mock.watch },
  threadEnvironment: { startTurn: {} },
}));
vi.mock("../../web/src/rpc/atomRegistry", () => ({
  appAtomRegistry: { get: mock.get, subscribe: mock.subscribe },
}));

const target = { environmentId: EnvironmentId.make("work"), threadId: ThreadId.make("chosen") };
const button = (name: string) => page.getByRole("button", { name, exact: true });
const audioKey = "t3code:voice-audio-grant:v1";
const decodeDestination = Schema.decodeUnknownSync(VoiceTranscriptionDestination);
const callButton = () => (
  <ThreadVoiceButton
    {...target}
    title="Working notes"
    runtimeMode="approval-required"
    interactionMode="plan"
  />
);

beforeEach(() => {
  vi.resetAllMocks();
  mock.subscribe.mockReturnValue(mock.unwatch);
  vi.stubGlobal("desktopBridge", {});
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  mock.mac = {
    httpBaseUrl: "http://127.0.0.1",
    environmentId: "mac",
    target: { _tag: "PrimaryConnectionTarget" },
  };
  mock.operate = mock.manage = mock.supported = true;
  mock.session.state.phase = "idle";
  mock.status.mockReturnValue(Effect.succeed({ supported: true, state: "ready" }));
  mock.transcribe.mockReturnValue(Effect.succeed({ text: "Read the notes" }));
  mock.synth.mockImplementation((_connection, text: string) =>
    Effect.succeed(new TextEncoder().encode(text)),
  );
  mock.decide.mockResolvedValue({ action: "thread", answer: "" });
  mock.open.mockResolvedValue({ decode: vi.fn(), play: vi.fn() });
  chooseAudioDestination(
    decodeDestination({
      kind: "cloud",
      environmentId: "mac",
      provider: "groq",
    }),
  );
});

afterEach(() => {
  window.localStorage.removeItem(audioKey);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps Groq dictation but transcribes the call on this Mac and queues only text in the chosen thread", async () => {
  const saved = window.localStorage.getItem(audioKey);
  expect(JSON.parse(saved!).destination.provider).toBe("groq");
  const play = vi.fn();
  mock.open.mockResolvedValue({
    decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
    play,
  });
  mock.send.mockImplementation(async ({ input }) => {
    mock.get.mockReturnValue({
      projection: {
        thread: { id: "chosen" },
        runs: [
          {
            id: "run",
            threadId: "chosen",
            userMessageId: input.message.messageId,
            status: "completed",
          },
        ],
        turnItems: [
          {
            type: "assistant_message",
            runId: "run",
            text: "Open [the notes](https://example.invalid/notes) or see https://example.invalid/share?id=1.",
          },
        ],
      },
    });
    return { _tag: "Success" };
  });
  await using _screen = await render(
    <>
      <textarea aria-label="Draft" defaultValue="do not send this" />
      {callButton()}
    </>,
  );
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect(button("Voice call in this thread").element().textContent?.trim()).toBe("");
  expect(mock.open).not.toHaveBeenCalled();
  expect(button("Start call").query()).toBeNull();
  await button("Voice call in this thread").click();
  expect(button("Voice call in this thread").query()).toBeNull();
  expect(button("Start call").query()).toBeNull();
  await expect.element(page.getByText("Listening")).toBeVisible();
  await expect.element(button("Your Turn")).toBeDisabled();
  await expect.element(button("Hang up")).toBeVisible();
  await page
    .getByRole("group", { name: "Thread voice call" })
    .screenshot({ path: "../tmp/mac-call-start.png" });
  const [signal, frame] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
  });
  const draft = page.getByLabelText("Draft").element();
  draft.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(mock.send).not.toHaveBeenCalled();
  const panel = page.getByRole("group", { name: "Thread voice call" }).element();
  await act(() => {
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await expect.element(page.getByText("Heard “Read the notes”")).toBeVisible();
  expect(mock.status).toHaveBeenCalledWith(mock.mac);
  expect(mock.transcribe).toHaveBeenCalledWith(
    mock.mac,
    expect.any(Uint8Array),
    expect.any(Object),
    expect.any(Function),
  );
  expect(mock.cloud).not.toHaveBeenCalled();
  expect(mock.send).toHaveBeenCalledTimes(1);
  expect(mock.send).toHaveBeenCalledWith({
    environmentId: "work",
    input: {
      threadId: "chosen",
      runtimeMode: "approval-required",
      interactionMode: "plan",
      dispatchMode: "queue",
      message: {
        messageId: expect.any(String),
        text: "Read the notes",
        role: "user",
        attachments: [],
      },
    },
  });
  expect(mock.watch).toHaveBeenCalledWith(target);
  expect(play).toHaveBeenCalledWith(
    "Open the notes or see the link in the thread.",
    expect.any(AbortSignal),
    expect.any(Function),
  );
  await expect.poll(() => mock.unwatch.mock.calls.length).toBe(1);
  await button("Hang up").click();
  expect(signal.aborted).toBe(true);
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect((draft as HTMLTextAreaElement).value).toBe("do not send this");
  expect(window.localStorage.getItem(audioKey)).toBe(saved);
});

it("replaces the handset with Starting and Hang up while connecting and cancels cleanly", async () => {
  const pendingOpen = Promise.withResolvers<{
    decode: ReturnType<typeof vi.fn>;
    play: ReturnType<typeof vi.fn>;
  }>();
  mock.open.mockReturnValue(pendingOpen.promise);
  await using _screen = await render(callButton());
  await button("Voice call in this thread").click();
  expect(button("Voice call in this thread").query()).toBeNull();
  await expect.element(page.getByText("Starting")).toBeVisible();
  await expect.element(button("Hang up")).toBeVisible();
  expect(button("Start call").query()).toBeNull();
  const [signal] = mock.open.mock.calls[0]!;
  await button("Hang up").click();
  expect(signal.aborted).toBe(true);
  await expect.element(button("Voice call in this thread")).toBeVisible();
  pendingOpen.resolve({ decode: vi.fn(), play: vi.fn() });
  await Promise.resolve();
  await expect.element(button("Voice call in this thread")).toBeVisible();
});

it("keeps panelHost empty during a normal call, handles Escape focus return, and retries in one click after mic denial", async () => {
  const onOpenChange = vi.fn();
  const onTranscript = vi.fn();
  const host = document.createElement("div");
  const panelHost = { current: host };
  mock.open
    .mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"))
    .mockResolvedValue({ decode: vi.fn(), play: vi.fn() });
  await using _screen = await render(
    <div>
      <div
        ref={(node) => {
          if (node) node.appendChild(host);
        }}
      />
      <ThreadVoiceButton
        {...target}
        title="Working notes"
        runtimeMode="approval-required"
        interactionMode="plan"
        panelHost={panelHost}
        onOpenChange={onOpenChange}
        onTranscript={onTranscript}
      />
    </div>,
  );
  const launcher = button("Voice call in this thread");
  await expect.element(launcher).toBeVisible();
  expect(launcher.element().textContent?.trim()).toBe("");
  expect(host.textContent).toBe("");

  await launcher.click();
  await expect.element(page.getByText(/Privacy & Security → Microphone/)).toBeVisible();
  expect(host.textContent).toContain("Privacy & Security → Microphone");
  await expect.element(launcher).toBeVisible();

  await launcher.click();
  expect(launcher.query()).toBeNull();
  await expect.element(page.getByText("Listening")).toBeVisible();
  expect(host.textContent).toBe("");
  expect(onOpenChange).toHaveBeenLastCalledWith(true);

  const inlineGroup = page.getByRole("group", { name: "Thread voice call" }).element();
  expect(document.activeElement).toBe(inlineGroup);
  await act(() => {
    inlineGroup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await expect.element(launcher).toBeVisible();
  expect(document.activeElement).toBe(launcher.element());
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
  expect(mock.open.mock.calls[1]![0].aborted).toBe(true);
});

async function clickCall() {
  const screen = await render(callButton());
  await button("Voice call in this thread").click();
  return screen;
}

it("displays an unspoken direct answer without claiming a message was sent", async () => {
  mock.decide.mockResolvedValueOnce({ action: "direct", answer: "Tomorrow is Tuesday." });
  mock.synth.mockReturnValue(Effect.fail({ _tag: "VoiceRejected" } as const));
  await using _screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  const [, frame] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
  });
  await button("Your Turn").click();
  await expect.element(page.getByText(/Speechify couldn’t speak. Tomorrow is Tuesday/)).toBeVisible();
  expect(mock.send).not.toHaveBeenCalled();
});

it("shows the unavailable Speechify voice and keeps the written reply when synthesis fails", async () => {
  const play = vi.fn();
  mock.open.mockResolvedValue({ decode: vi.fn(), play });
  mock.synth.mockReturnValue(Effect.fail({ _tag: "VoiceRejected" } as const));
  mock.send.mockImplementation(async ({ input }) => {
    mock.get.mockReturnValue({
      projection: {
        thread: { id: "chosen" },
        runs: [
          {
            id: "run",
            threadId: "chosen",
            userMessageId: input.message.messageId,
            status: "completed",
          },
        ],
        turnItems: [
          {
            type: "assistant_message",
            runId: "run",
            messageId: "reply",
            text: "Here is your answer.",
            streaming: false,
          },
        ],
      },
    });
    return { _tag: "Success" };
  });
  const systemVoice = vi.spyOn(window.speechSynthesis, "speak");
  await using _screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  const [, frame] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
  });
  await button("Your Turn").click();
  await expect.element(page.getByText(/Speechify couldn’t speak/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Check Read Aloud settings" }))
    .toHaveAttribute("href", "/settings/voice#read-aloud");
  expect(mock.synth).toHaveBeenCalledWith(mock.mac, "Here is your answer.");
  expect(mock.send).toHaveBeenCalledOnce();
  expect(play).not.toHaveBeenCalled();
  expect(systemVoice).not.toHaveBeenCalled();
});

it.each(["Apple Speech", "another computer", "an offline computer", "this Mac"])(
  "keeps dictation on %s and checks only the Mac for the call",
  async (choice) => {
    chooseAudioDestination(
      choice === "Apple Speech"
        ? { kind: "device" }
        : {
            kind: "environment",
            environmentId: EnvironmentId.make(
              choice === "this Mac" ? "mac" : choice === "another computer" ? "work" : "offline",
            ),
          },
    );
    const saved = window.localStorage.getItem(audioKey);
    await using _screen = await clickCall();
    await expect.element(page.getByText("Listening")).toBeVisible();
    expect(mock.status).toHaveBeenCalledWith(mock.mac);
    await button("Hang up").click();
    expect(window.localStorage.getItem(audioKey)).toBe(saved);
  },
);

it("respects disabled audio and links to the setting without requesting a microphone", async () => {
  chooseAudioDestination(null);
  await using _screen = await clickCall();
  await expect.element(page.getByText(/Voice input is off/)).toBeVisible();
  await page
    .getByRole("group", { name: "Thread voice call" })
    .screenshot({ path: "../tmp/mac-call-off.png" });
  expect(
    page.getByRole("link", { name: "Voice settings" }).element().getAttribute("href"),
  ).toContain("/settings/voice#voice-transcription-destination");
  expect(button("Start call").query()).toBeNull();
  expect(mock.open).not.toHaveBeenCalled();
});

it.each([
  [
    "a remote host",
    () => {
      mock.mac.httpBaseUrl = "https://example.invalid";
    },
  ],
  [
    "a tunnel on localhost",
    () => {
      mock.mac.target._tag = "SshConnectionTarget";
    },
  ],
  [
    "a different environment",
    () => {
      mock.mac.environmentId = "work";
    },
  ],
  [
    "an unavailable speech service",
    () => {
      mock.supported = false;
    },
  ],
  [
    "missing permission to run turns",
    () => {
      mock.operate = false;
    },
  ],
  [
    "active dictation",
    () => {
      mock.session.state.phase = "recording";
    },
  ],
] as const)("prevents capture with %s", async (_reason, setup) => {
  setup();
  await using _screen = await clickCall();
  expect(button("Start call").query()).toBeNull();
  expect(mock.status).not.toHaveBeenCalled();
  expect(mock.open).not.toHaveBeenCalled();
});

it("offers a local download for the selected missing model, then waits for a fresh call click", async () => {
  const saved = window.localStorage.getItem(audioKey);
  mock.status.mockReturnValueOnce(
    Effect.succeed({
      supported: true,
      state: "missing-model",
      modelId: "fixture",
      model: "Test speech",
      size: 6_000_000,
    }),
  );
  mock.download.mockReturnValue(
    Effect.succeed({ models: [{ id: "fixture", state: "installed" }] }),
  );
  await using _screen = await clickCall();
  await expect.element(page.getByText(/Calls need Test speech/)).toBeVisible();
  await page
    .getByRole("group", { name: "Thread voice call" })
    .screenshot({ path: "../tmp/mac-call-download.png" });
  expect(button("Start call").query()).toBeNull();
  expect(mock.open).not.toHaveBeenCalled();
  expect(mock.download).not.toHaveBeenCalled();
  await button("Download model (6 MB)").click();
  expect(mock.download).toHaveBeenCalledWith(mock.mac, "fixture");
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect(mock.open).not.toHaveBeenCalled();
  await button("Voice call in this thread").click();
  await expect.element(page.getByText("Listening")).toBeVisible();
  expect(window.localStorage.getItem(audioKey)).toBe(saved);
});

it("does not download without settings permission", async () => {
  mock.manage = false;
  mock.status.mockReturnValue(
    Effect.succeed({ supported: true, state: "missing-model", model: "Test speech" }),
  );
  await using _screen = await clickCall();
  await expect.element(page.getByText(/Ask the Mac’s owner/)).toBeVisible();
  expect(mock.download).not.toHaveBeenCalled();
  expect(mock.open).not.toHaveBeenCalled();
});

it("explains denied Mac microphone access without retrying automatically", async () => {
  mock.open.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
  await using _screen = await clickCall();
  await expect.element(page.getByText(/Privacy & Security → Microphone/)).toBeVisible();
  await page
    .getByRole("group", { name: "Thread voice call" })
    .screenshot({ path: "../tmp/mac-call-permission.png" });
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect(mock.open).toHaveBeenCalledTimes(1);
  expect(mock.open.mock.calls[0]![0].aborted).toBe(true);
  expect(mock.send).not.toHaveBeenCalled();
});

it("keeps failed call audio in the local retry queue even with cloud dictation enabled", async () => {
  mock.transcribe.mockReturnValue(Effect.fail({ _tag: "LocalInferenceFailed" } as const));
  await using _screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  const [, frame] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
  });
  await button("Your Turn").click();
  await button("Retry locally").click();
  await expect.element(button("Retry locally")).toBeVisible();
  expect(mock.transcribe.mock.calls.map(([connection]) => connection)).toEqual([
    mock.mac,
    mock.mac,
  ]);
  expect(mock.cloud).not.toHaveBeenCalled();
  expect(mock.send).not.toHaveBeenCalled();
});

it("stops on revocation during local transcription and ignores a late transcript", async () => {
  const pending = Promise.withResolvers<{ text: string }>();
  mock.transcribe.mockReturnValue(Effect.promise(() => pending.promise));
  await using _screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  const [signal, frame, , allowed] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
  });
  await button("Your Turn").click();
  expect(mock.transcribe).toHaveBeenCalledOnce();
  const canSend = mock.transcribe.mock.calls[0]![3];
  expect(canSend()).toBe(true);
  await act(() => {
    chooseAudioDestination(null);
    expect(canSend()).toBe(false);
  });
  await expect.element(page.getByText(/Voice input is off/)).toBeVisible();
  expect(signal.aborted).toBe(true);
  expect(allowed()).toBe(false);
  await act(async () => {
    pending.resolve({ text: "stale transcript" });
    await pending.promise;
    chooseAudioDestination({ kind: "device" });
  });
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect(canSend()).toBe(false);
  expect(mock.open).toHaveBeenCalledOnce();
  expect(mock.send).not.toHaveBeenCalled();
  expect(mock.cloud).not.toHaveBeenCalled();
});

it("ends a call if dictation starts or local permission goes away", async () => {
  await using screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  mock.session.state.phase = "recording";
  await screen.rerender(callButton());
  await expect.element(page.getByText(/Finish dictation/)).toBeVisible();
  expect(mock.open.mock.calls[0]![0].aborted).toBe(true);
  mock.session.state.phase = "idle";
  await screen.rerender(callButton());
  await expect.element(button("Voice call in this thread")).toBeVisible();
  expect(mock.open).toHaveBeenCalledTimes(1);
  await button("Voice call in this thread").click();
  await expect.element(page.getByText("Listening")).toBeVisible();
  mock.operate = false;
  await screen.rerender(callButton());
  expect(mock.open.mock.calls[1]![0].aborted).toBe(true);
  await expect.element(page.getByText(/permission to run turns/)).toBeVisible();
  await button("Voice call in this thread").click();
  expect(mock.open).toHaveBeenCalledTimes(2);
});

it.each([
  { text: "What does that mean?", send: true },
  { text: "Instead, change the schedule.", send: true },
  { text: "Stop reading.", send: false },
  { text: "Go on.", send: false },
  { text: "", send: false },
])("joins work quietly and handles an interruption with '$text'", async ({ text, send }) => {
  const original = { id: "active", threadId: "chosen", userMessageId: "typed", status: "running" };
  const earlier = {
    type: "assistant_message",
    runId: "active",
    messageId: "before",
    text: "Already visible. ".repeat(40),
    streaming: false,
  };
  const projection = { thread: { id: "chosen" }, runs: [original], turnItems: [earlier] };
  mock.get.mockReturnValue({ projection });
  const played: string[] = [];
  const play = vi.fn(async (clip: string, signal: AbortSignal, start: () => void) => {
    played.push(clip);
    start();
    if (played.length === 1) {
      await new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
  });
  mock.open.mockResolvedValue({
    decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
    play,
  });
  mock.send.mockImplementation(async ({ input }) => {
    projection.runs.push({
      id: "answer",
      threadId: "chosen",
      userMessageId: input.message.messageId,
      status: "completed",
    });
    projection.turnItems.push({
      ...earlier,
      runId: "answer",
      messageId: "direct",
      text: "Direct answer.",
    });
    return { _tag: "Success" };
  });
  await using _screen = await render(callButton());
  await button("Voice call in this thread").click();
  await expect.poll(() => mock.subscribe.mock.calls.length).toBe(1);
  const frame = mock.open.mock.calls[0]![1];
  function frames(count: number, level: number) {
    const samples = new Float32Array(800).fill(level);
    for (let i = 0; i < count; i++) frame(samples);
  }
  await act(async () => {
    frames(12000, 0);
  });
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  expect(mock.send).not.toHaveBeenCalled();
  expect(played).toEqual([]);
  await act(async () => {
    original.status = "completed";
    projection.turnItems.push(
      { ...earlier, messageId: "after", text: "Next reply." },
      { ...earlier, messageId: "last", text: "Final passage." },
    );
    mock.subscribe.mock.calls[0]![1]();
  });
  await expect.poll(() => played).toEqual(["Next reply."]);
  mock.transcribe.mockReturnValue(Effect.succeed({ text }));
  await act(async () => {
    frames(1, 0.05);
    expect(play.mock.calls[0]![1].aborted).toBe(true);
    frames(4, 0.05);
    frames(30, 0);
  });
  await expect.element(page.getByText("Listening", { exact: true })).toBeVisible();
  expect(mock.send).toHaveBeenCalledTimes(send ? 1 : 0);
  expect(played).toEqual(["Next reply.", ...(send ? ["Direct answer."] : [])]);
  expect(mock.synth.mock.calls.filter((args) => args[1] === "Next reply.")).toHaveLength(1);
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await button("Hang up").click();
  expect(mock.open.mock.calls[0]![0].aborted).toBe(true);
});

it("keeps Your Turn enabled during auto-pause recognition, prepare classification, and held fragments so manual send bypasses hold", async () => {
  const pendingTranscribe = Promise.withResolvers<{ text: string }>();
  const pendingDecision = Promise.withResolvers<{ action: "hold" | "thread"; answer: string }>();
  mock.transcribe.mockReturnValue(Effect.promise(() => pendingTranscribe.promise));
  mock.decide
    .mockReturnValueOnce(pendingDecision.promise)
    .mockResolvedValueOnce({ action: "thread", answer: "" });
  mock.send.mockImplementation(async ({ input }) => {
    mock.get.mockReturnValue({
      projection: {
        thread: { id: "chosen" },
        runs: [
          {
            id: "run",
            threadId: "chosen",
            userMessageId: input.message.messageId,
            status: "completed",
          },
        ],
        turnItems: [{ type: "assistant_message", runId: "run", text: "Got it." }],
      },
    });
    return { _tag: "Success" };
  });
  await using _screen = await clickCall();
  await expect.element(page.getByText("Listening")).toBeVisible();
  const [, frame] = mock.open.mock.calls[0]!;
  await act(() => {
    for (let i = 0; i < 6; i++) frame(new Float32Array(800).fill(0.05));
    for (let i = 0; i < 25; i++) frame(new Float32Array(800));
  });
  await expect.element(page.getByText("Transcribing")).toBeVisible();
  await expect.element(button("Your Turn")).toBeEnabled();

  await act(async () => {
    pendingTranscribe.resolve({ text: "When somebody" });
    await pendingTranscribe.promise;
  });
  await expect.poll(() => mock.decide.mock.calls.length).toBe(1);
  await expect.element(page.getByText("Transcribing")).toBeVisible();
  await expect.element(button("Your Turn")).toBeEnabled();

  await act(async () => {
    pendingDecision.resolve({ action: "hold", answer: "" });
    await pendingDecision.promise;
  });
  await expect.element(page.getByText("Listening")).toBeVisible();
  expect(mock.send).not.toHaveBeenCalled();
  await expect.element(button("Your Turn")).toBeEnabled();

  await button("Your Turn").click();
  await expect.poll(() => mock.send.mock.calls.length).toBe(1);
  expect(mock.send.mock.calls[0]![0].input.message.text).toBe("When somebody");
  await button("Hang up").click();
});
