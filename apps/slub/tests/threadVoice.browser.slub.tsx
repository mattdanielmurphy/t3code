import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "../../web/src/index.css";
import { act, render } from "../../web/test/render";
import { ThreadVoiceButton } from "../ThreadVoiceButton";

const mock = vi.hoisted(() => ({
  open: vi.fn(),
  send: vi.fn(),
  watch: vi.fn(),
  get: vi.fn(),
  unwatch: vi.fn(),
  destination: {
    prepared: { httpBaseUrl: "http://127.0.0.1", environmentId: "mac" },
    grantId: "grant",
  },
}));
vi.mock("../threadVoiceAudio", () => ({ openCallAudio: mock.open }));
vi.mock("../../web/src/hooks/useSettings", () => ({ getClientSettings: () => ({}) }));
vi.mock("../../web/src/speech/voiceConsent", () => ({ bindAudioGrant: () => () => true }));
vi.mock("../../web/src/speech/useEnvironmentSpeechInput", () => ({
  useVoiceTranscriptionDestination: () => mock.destination,
}));
vi.mock("../../web/src/speech/voiceInputSession", () => ({
  useRetainedVoiceInputSession: () => ({ state: { phase: "idle" } }),
  useVoiceInputSessionSnapshot: () => ({ state: { phase: "idle" } }),
}));
vi.mock("../../web/src/speech/runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: async () => ({ supported: true, state: "ready", text: "Read the notes" }),
}));
vi.mock("../../web/src/state/environments", () => ({ usePrimaryEnvironmentId: () => "mac" }));
vi.mock("../../web/src/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mock.send,
}));
vi.mock("../../web/src/state/threads", () => ({
  environmentThreadDetails: { threadAtom: mock.watch },
  threadEnvironment: { startTurn: {} },
}));
vi.mock("../../web/src/rpc/atomRegistry", () => ({
  appAtomRegistry: { get: mock.get, subscribe: () => mock.unwatch },
}));

it("a real call panel queues only the spoken turn in its original environment and preserves the draft", async () => {
  vi.stubGlobal("desktopBridge", {});
  const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const target = { environmentId: EnvironmentId.make("work"), threadId: ThreadId.make("chosen") };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const play = vi.fn();
  mock.open.mockResolvedValue(play);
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
  try {
    await using _screen = await render(
      <>
        <textarea aria-label="Draft" defaultValue="do not send this" />
        <ThreadVoiceButton
          {...target}
          title="Working notes"
          runtimeMode="approval-required"
          interactionMode="plan"
        />
      </>,
    );
    await button("Voice call in this thread").click();
    expect(mock.open).not.toHaveBeenCalled();
    await expect.element(page.getByText("Working notes")).toBeVisible();
    await button("Start call").click();
    await expect.element(page.getByText("Listening")).toBeVisible();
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
    expect(mock.unwatch).toHaveBeenCalledOnce();
    await button("Hang up").click();
    expect(signal.aborted).toBe(true);
    expect((draft as HTMLTextAreaElement).value).toBe("do not send this");
  } finally {
    platform.mockRestore();
    focused.mockRestore();
    vi.unstubAllGlobals();
  }
});
