import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { ThreadRunSummary } from "@t3tools/client-runtime/state/models";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import type { ChatMessage } from "../types";
import { act, render } from "../../test/render";
import {
  noteReadAloudCompletion,
  rememberReadAloudSend,
  stopReadAloud,
  suppressReadAloud,
  useReadAloud,
} from "../readAloud";
import { useAutoReadAloud } from "./useAutoReadAloud";

const mock = vi.hoisted(() => ({
  prepared: {} as PreparedConnection,
  projection: null as null | {
    turnItems: Array<{
      type: "assistant_message";
      runId: string;
      messageId: string;
      text: string;
      streaming: boolean;
      delivery?: string;
    }>;
  },
  runEnvironmentSpeech: vi.fn(),
}));

vi.mock("./runEnvironmentSpeech", () => ({
  runEnvironmentSpeech: mock.runEnvironmentSpeech,
}));
vi.mock("../hooks/useSettings", () => ({
  getClientSettings: () => DEFAULT_CLIENT_SETTINGS,
  persistClientSettingsPatch: vi.fn(),
}));
vi.mock("../i18n/messages", () => ({ m: (message: string) => message }));
vi.mock("../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    presentation: {
      serverConfig: { settings: { cloudSpeechCredentials: { speechify: true } } },
    },
  }),
}));
vi.mock("../state/session", () => ({
  usePreparedConnection: () => Option.some(mock.prepared),
}));
vi.mock("../state/threads", () => ({
  environmentThreadDetails: {
    threadAtom: () => "thread-atom",
  },
}));
vi.mock("../rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: () => (mock.projection ? { projection: mock.projection } : undefined),
  },
}));

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");

function makeRun(
  runId: string,
  status: ThreadRunSummary["status"] = "completed",
): ThreadRunSummary {
  return {
    runId: RunId.make(runId),
    status,
    requestedAt: "2026-12-20T00:00:00.000Z",
    startedAt: "2026-12-20T00:00:00.000Z",
    completedAt: status === "completed" ? "2026-12-20T00:00:01.000Z" : null,
    assistantMessageId: null,
  };
}

function makeUserMessage(id: string, runId: string): ChatMessage {
  return {
    id: MessageId.make(id),
    role: "user",
    runId: RunId.make(runId),
    text: "hello",
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    streaming: false,
  };
}

function Probe({
  run,
  messages,
  active = true,
}: {
  run: ThreadRunSummary | null;
  messages: readonly ChatMessage[];
  active?: boolean;
}) {
  useAutoReadAloud(ENV_ID, THREAD_ID, run, messages, active);
  return null;
}

function setupAutoReadEnv() {
  const activeSuppressions: Array<() => void> = [];
  const plays: Array<PromiseWithResolvers<void>> = [];
  const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible",
  });
  const audio = {
    src: "",
    onended: () => {},
    onerror: () => {},
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    play: vi.fn(() => {
      plays.at(-1)?.resolve();
      return Promise.resolve();
    }),
  };
  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio;
    }),
  );
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:auto-read");
  mock.runEnvironmentSpeech.mockResolvedValue(new Uint8Array([1]));

  const nextPlay = () => {
    const played = Promise.withResolvers<void>();
    plays.push(played);
    return played.promise.then(() => Promise.resolve());
  };
  const acquireSuppression = () => {
    const release = suppressReadAloud();
    activeSuppressions.push(release);
    return release;
  };

  return {
    audio,
    nextPlay,
    acquireSuppression,
    [Symbol.dispose]() {
      while (activeSuppressions.length) activeSuppressions.pop()!();
      mock.projection = null;
      stopReadAloud();
      if (originalVisibility) {
        Object.defineProperty(document, "visibilityState", originalVisibility);
      } else {
        delete (document as { visibilityState?: unknown }).visibilityState;
      }
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      mock.runEnvironmentSpeech.mockReset();
    },
  };
}

it("stops preexisting auto-read on suppression, ignores in-call completions, and plays fresh turns after release", async () => {
  using env = setupAutoReadEnv();
  mock.projection = {
    turnItems: [
      {
        type: "assistant_message",
        runId: "run-1",
        messageId: "assistant-1",
        text: "First reply.",
        streaming: false,
      },
    ],
  };

  rememberReadAloudSend(ENV_ID, THREAD_ID, "user-1");
  const playedFirst = env.nextPlay();
  await using screen = await render(
    <Probe run={makeRun("run-1")} messages={[makeUserMessage("user-1", "run-1")]} />,
  );

  await act(async () => {
    noteReadAloudCompletion(ENV_ID, THREAD_ID, "run-1");
  });
  await playedFirst;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(useReadAloud.getState().messageId).toBe("assistant-1");

  // Starting a voice call immediately stops preexisting global auto-read playback.
  const release = env.acquireSuppression();
  expect(env.audio.pause).toHaveBeenCalledTimes(1);
  expect(useReadAloud.getState().phase).toBe("idle");

  // A completion arriving while suppressed is ignored and must not start audio during or after hangup.
  mock.projection = {
    turnItems: [
      {
        type: "assistant_message",
        runId: "run-2",
        messageId: "assistant-2",
        text: "In-call reply.",
        streaming: false,
      },
    ],
  };
  rememberReadAloudSend(ENV_ID, THREAD_ID, "user-2");
  await screen.rerender(
    <Probe run={makeRun("run-2")} messages={[makeUserMessage("user-2", "run-2")]} />,
  );
  await act(async () => {
    noteReadAloudCompletion(ENV_ID, THREAD_ID, "run-2");
  });
  expect(useReadAloud.getState().completion).toBeNull();
  expect(env.audio.play).toHaveBeenCalledTimes(1);

  // Hanging up must not resume run-1 or replay run-2.
  await act(async () => {
    release();
  });
  expect(useReadAloud.getState().phase).toBe("idle");
  expect(env.audio.play).toHaveBeenCalledTimes(1);

  // A fresh send completing after release plays normally.
  mock.projection = {
    turnItems: [
      {
        type: "assistant_message",
        runId: "run-3",
        messageId: "assistant-3",
        text: "Post-call reply.",
        streaming: false,
      },
    ],
  };
  rememberReadAloudSend(ENV_ID, THREAD_ID, "user-3");
  const playedAfter = env.nextPlay();
  await screen.rerender(
    <Probe run={makeRun("run-3")} messages={[makeUserMessage("user-3", "run-3")]} />,
  );
  await act(async () => {
    noteReadAloudCompletion(ENV_ID, THREAD_ID, "run-3");
  });
  await playedAfter;
  await Promise.resolve();
  expect(useReadAloud.getState().phase).toBe("playing");
  expect(useReadAloud.getState().messageId).toBe("assistant-3");
  expect(env.audio.play).toHaveBeenCalledTimes(2);
});

it("does not play stale pre-call sends that finish after hangup or stray completions set while suppressed", async () => {
  using env = setupAutoReadEnv();
  mock.projection = {
    turnItems: [
      {
        type: "assistant_message",
        runId: "run-pre",
        messageId: "assistant-pre",
        text: "Pre-call reply.",
        streaming: true,
      },
    ],
  };

  rememberReadAloudSend(ENV_ID, THREAD_ID, "user-pre");
  await using screen = await render(
    <Probe
      run={makeRun("run-pre", "running")}
      messages={[makeUserMessage("user-pre", "run-pre")]}
    />,
  );

  // Voice call starts and ends before the pre-call run finishes.
  const release = env.acquireSuppression();

  // Even if a completion is injected directly into the store while suppressed, useAutoReadAloud clears and ignores it.
  await act(async () => {
    useReadAloud.setState({
      completion: { environmentId: ENV_ID, threadId: THREAD_ID, runId: "run-pre" },
    });
  });
  expect(useReadAloud.getState().completion).toBeNull();
  expect(env.audio.play).not.toHaveBeenCalled();

  release();

  // Pre-call turn finishes after hangup: must not trigger stale automatic audio.
  mock.projection = {
    turnItems: [
      {
        type: "assistant_message",
        runId: "run-pre",
        messageId: "assistant-pre",
        text: "Pre-call reply.",
        streaming: false,
      },
    ],
  };
  await screen.rerender(
    <Probe
      run={makeRun("run-pre", "completed")}
      messages={[makeUserMessage("user-pre", "run-pre")]}
    />,
  );
  await act(async () => {
    noteReadAloudCompletion(ENV_ID, THREAD_ID, "run-pre");
  });
  expect(env.audio.play).not.toHaveBeenCalled();
  expect(useReadAloud.getState().phase).toBe("idle");
});
