import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import "~/index.css";
import { render } from "../../../test/render";
import { chooseAudioDestination, chooseTranscriptCleanup } from "../../speech/voiceConsent";

const mocks = vi.hoisted(() => ({ transcribeCalls: 0 }));
const environment = vi.hoisted(() => ({
  environmentId: "environment",
  serverConfig: {
    environment: { capabilities: { voiceTranscription: true, cloudVoiceTranscription: false } },
  },
}));
const preparedConnection = vi.hoisted(() => ({
  environmentId: "environment",
  label: "environment",
}));
vi.mock(import("../../state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentScope: () => true,
  usePreparedConnection: ((environmentId: string | null) =>
    environmentId === preparedConnection.environmentId
      ? Option.some(preparedConnection)
      : Option.none()) as never,
}));
vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: ((environmentId: string | null) =>
    environmentId === environment.environmentId ? environment : null) as never,
}));
vi.mock(import("../../speech/runEnvironmentSpeech"), () => ({
  runEnvironmentSpeech: Effect.runPromise as never,
}));
vi.mock(import("@t3tools/client-runtime/voice-input"), async (importOriginal) => ({
  ...(await importOriginal()),
  getEnvironmentSpeechStatus: (() =>
    Effect.succeed({
      supported: true,
      state: "ready",
      modelId: "test-model",
      model: "Test",
      size: 1,
      supportsStreaming: false,
      supportsTranslation: false,
      acceleration: "auto",
      benchmarkTier: "accelerated",
      modelUnloadTimeout: "min_15",
      gpuDevices: [],
    })) as never,
}));
vi.mock(import("../../speech/browserVoiceInput"), () => ({
  createAppleSpeechVoiceInputPlatform: vi.fn() as never,
  createBrowserVoiceInputPlatform: (() => ({
    recorder: {
      uri: "blob:recording",
      prepareToRecordAsync: async () => {},
      record() {},
      stop: async () => {},
    },
    transcriber: {
      prepare: async () => ({
        locale: "en",
        transcribe: async () => {
          mocks.transcribeCalls += 1;
          return "dictated answer";
        },
      }),
    },
    cancelRecording() {},
    deleteRecording() {},
  })) as never,
}));
import { ComposerQuestions } from "./ComposerQuestions";

it("dictates into the Other answer field", async () => {
  const environmentId = EnvironmentId.make("environment");
  chooseAudioDestination({ kind: "environment", environmentId });
  chooseTranscriptCleanup(false);
  const onChange = vi.fn();
  await using _screen = await render(
    <ComposerQuestions
      questions={[{ id: "style", text: "Which style?" }]}
      answers={{}}
      disabled={false}
      held={false}
      environmentId={environmentId}
      onChange={onChange}
      onSendAnyway={vi.fn()}
    />,
  );
  await page.getByRole("button", { name: "Start voice input" }).click();
  await expect.element(page.getByRole("button", { name: "Finish voice input" })).toBeVisible();
  await page.getByRole("button", { name: "Finish voice input" }).click();
  await vi.waitFor(() =>
    expect(onChange).toHaveBeenCalledWith({
      questionId: "style",
      selections: [],
      text: "dictated answer",
      skipped: false,
    }),
  );
});

it("stops dictation when the question is skipped", async () => {
  const environmentId = EnvironmentId.make("environment");
  chooseAudioDestination({ kind: "environment", environmentId });
  chooseTranscriptCleanup(false);
  mocks.transcribeCalls = 0;
  await using _screen = await render(
    <ComposerQuestions
      questions={[{ id: "style", text: "Which style?" }]}
      answers={{}}
      disabled={false}
      held={false}
      environmentId={environmentId}
      onChange={vi.fn()}
      onSendAnyway={vi.fn()}
    />,
  );
  await page.getByRole("button", { name: "Start voice input" }).click();
  await expect.element(page.getByRole("button", { name: "Finish voice input" })).toBeVisible();
  await page.getByRole("button", { name: "Skip", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: "Finish voice input" }))
    .not.toBeInTheDocument();
  expect(mocks.transcribeCalls).toBe(0);
});
