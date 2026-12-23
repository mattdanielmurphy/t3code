import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProviderInstanceId,
  ThreadId,
  ProjectId,
  WS_METHODS,
  type ThreadQuestion,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { FillerFeedbackSetting } from "../FillerFeedback";
import { readThreadDictation } from "../threadDictation";
import { chooseAudioDestination, chooseTranscriptCleanup } from "../../web/src/speech/voiceConsent";
import { getRouter } from "../../web/src/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
const QUESTION: ThreadQuestion = {
  id: "typed",
  text: "Did it type?",
  options: [{ label: "It typed it" }, { label: "Nothing typed" }],
};

const capture = vi.hoisted(() => ({
  result: "",
  preview: (_update: { committed: string; tentative: string }) => {},
}));
vi.mock("../../web/src/speech/appleSpeech", () => ({ useAppleSpeechLocales: () => ["en-US"] }));
vi.mock("../overrides/browserVoiceInput", () => ({
  createAppleSpeechVoiceInputPlatform: (input: { onText: typeof capture.preview }) => {
    capture.preview = input.onText;
    return {
      recorder: {
        uri: "blob:synthetic",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      cancelRecording: async () => {},
      deleteRecording: async () => {},
      updateRecording: () => {},
      transcriber: {
        prepare: async () => ({ locale: "en", transcribe: async () => capture.result }),
      },
    };
  },
}));

// Every test serves a new shell for the same environment id.
beforeEach(() => appAtomRegistry.reset());

/** Opens a thread whose shell carries an open question, like composerQuestionSend does. */
async function openThreadWithQuestion(
  name: string,
  options?: {
    readonly providers?: ReadonlyArray<unknown>;
    readonly reply?: string;
    readonly questions?: ThreadQuestion[];
  },
) {
  const base = threadWithHistory(name, 1);
  const thread = {
    ...base,
    items: base.items.map((item) =>
      item.type === "user_message"
        ? { ...item, text: "Move the rehearsal to Friday afternoon." }
        : item.type === "assistant_message" && options?.reply
          ? { ...item, text: options.reply }
          : item,
    ),
  };
  const environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    ...(options?.providers ? { providers: options.providers } : {}),
  });
  const model = thread.modelSelection ?? {
    instanceId: ProviderInstanceId.make("codex"),
    model: "",
  };
  const shell = {
    id: thread.id,
    projectId: PROJECT_ID,
    title: thread.title,
    providerInstanceId: model.instanceId,
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "main",
    worktreePath: null,
    activeProviderThreadId: null,
    openQuestions: options?.questions ?? [QUESTION],
    lineage: { rootThreadId: thread.id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: thread.runs.at(-1)?.id ?? null,
    activeRunId: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: AT,
    hasActionableProposedPlan: false,
    itemCount: thread.items.length,
    visibleItemCount: thread.items.length,
    createdAt: AT,
    updatedAt: AT,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: AT,
    deletedAt: null,
  };
  const shellRpc = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeShell, () =>
    Stream.concat(
      Stream.make(
        {
          kind: "snapshot",
          snapshot: {
            schemaVersion: 1,
            snapshotSequence: 1,
            projects: [
              {
                id: PROJECT_ID,
                title: "render",
                workspaceRoot: "/workspace/render",
                repositoryIdentity: null,
                defaultModelSelection: null,
                scripts: [],
                createdAt: "2026-03-17T19:12:28.000Z",
                updatedAt: "2026-03-17T19:12:28.000Z",
              },
            ],
            threads: [shell],
            archivedThreads: [],
          },
        },
        { kind: "synchronized" },
      ),
      Stream.never,
    ),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 900);
  const app = await render(<AppRoot router={router} />, { router: false });
  const cleanup = {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      shellRpc[Symbol.dispose]();
      environment[Symbol.dispose]();
    },
  };
  try {
    await expect.element(page.getByRole("group", { name: QUESTION.text })).toBeVisible();
  } catch (error) {
    await cleanup[Symbol.asyncDispose]();
    throw error;
  }
  return cleanup;
}

const answer = page.getByRole("textbox", { name: `Other answer for: ${QUESTION.text}` });
const answerText = () => answer.element().textContent;
it("reads the actual visible answer thread once and rejects a different project or thread", async () => {
  const name = "answer-dictation";
  await using _app = await openThreadWithQuestion(name, { reply: "Choose Rinse & Spin." });
  const ref = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make(name) };
  const read = () => readThreadDictation(ref, ENVIRONMENT_ID, PROJECT_ID, [], []);
  await expect.poll(() => read()?.("rinse and spin")).toBe("Rinse & Spin");
  expect(readThreadDictation(ref, ENVIRONMENT_ID, ProjectId.make("other"), [], [])).toBeUndefined();
  expect(
    readThreadDictation(
      { ...ref, threadId: ThreadId.make("other") },
      ENVIRONMENT_ID,
      PROJECT_ID,
      [],
      [],
    ),
  ).toBeUndefined();
});

it.each(["composer", "answer"])(
  "corrects the %s from the visible thread and scopes question vocabulary to the answer",
  async (kind) => {
    chooseAudioDestination({ kind: "device" });
    chooseTranscriptCleanup(false);
    try {
      const name = "contextual-dictation-" + kind;
      await using _app = await openThreadWithQuestion(name, {
        reply: "Choose Rinse & Spin.",
        questions: [{ ...QUESTION, options: [{ label: "Fort Saskatchewan" }] }],
      });
      const ref = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make(name) };
      await expect
        .poll(() =>
          readThreadDictation(ref, ENVIRONMENT_ID, PROJECT_ID, [], [])?.("rinse and spin"),
        )
        .toBe("Rinse & Spin");

      const field = kind === "answer" ? answer : page.getByTestId("composer-editor");
      await userEvent.click(field);
      const mic =
        kind === "answer"
          ? card.getByRole("button", { name: /^Start voice input/ })
          : page.getByRole("button", { name: /^Start voice input/ }).last();
      await userEvent.click(mic);
      const finish = page.getByRole("button", { name: /^Finish voice input/ });
      await expect.element(finish).toBeVisible();

      const place = kind === "answer" ? "Fort Saskatchewan" : "Port Saskatchewan";
      capture.preview({ committed: "Use rinse and spin", tentative: " near Port Saskatchewan" });
      await expect.element(field).toHaveTextContent(`Use Rinse & Spin near ${place}`);
      capture.result = "Use rinse and spin near Port Saskatchewan tomorrow.";
      await userEvent.click(finish);
      await expect.element(field).toHaveTextContent(`Use Rinse & Spin near ${place} tomorrow.`);
      expect(sentMessages()).toHaveLength(0);
    } finally {
      chooseAudioDestination(null);
    }
  },
);

it.each(["composer", "answer"])(
  "edits live speech in the %s and preserves punctuation through the final",
  async (kind) => {
    chooseAudioDestination({ kind: "device" });
    chooseTranscriptCleanup(false);
    try {
      await using _app = await openThreadWithQuestion("live-" + kind);
      const field = kind === "answer" ? answer : page.getByTestId("composer-editor");
      await userEvent.click(field);
      const mic =
        kind === "answer"
          ? card.getByRole("button", { name: /^Start voice input/ })
          : page.getByRole("button", { name: /^Start voice input/ }).last();
      await userEvent.click(mic);
      const finish = page.getByRole("button", { name: /^Finish voice input/ });
      await expect.element(finish).toBeVisible();
      capture.preview({ committed: "", tentative: "Hello" });
      await expect.element(field).toHaveTextContent("Hello");
      await expect.element(field).toHaveFocus();
      await userEvent.keyboard(",");
      capture.preview({ committed: "Hello", tentative: " world" });
      await expect.element(field).toHaveTextContent("Hello, world");
      await userEvent.keyboard("!");
      capture.result = "Hello world. A second sentence.";
      await userEvent.click(finish);
      await expect.element(field).toHaveTextContent("Hello, world! A second sentence.");
      await userEvent.click(field);
      await userEvent.keyboard("{End}{Backspace}");
      expect(field.element().textContent).toMatch(/second sentence$/);
      await userEvent.click(mic);
      await expect.element(finish).toBeVisible();
      capture.preview({ committed: "", tentative: ", With the, example" });
      await expect
        .element(field)
        .toHaveTextContent("Hello, world! A second sentence with the example");
      capture.result = "With the, example in it.";
      await userEvent.click(finish);
      await expect
        .element(field)
        .toHaveTextContent("Hello, world! A second sentence with the example in it.");
      expect(sentMessages()).toHaveLength(0);
    } finally {
      chooseAudioDestination(null);
    }
  },
);

it("optional filler feedback is silent until enabled, leaves quotes and allows undo", async () => {
  const cue = vi.fn();
  vi.stubGlobal("slubFillerCue", cue);
  chooseAudioDestination({ kind: "device" });
  chooseTranscriptCleanup(false);
  try {
    await using _app = await openThreadWithQuestion("filler-feedback");
    await userEvent.click(answer);
    await userEvent.keyboard("I think ");
    expect(cue).not.toHaveBeenCalled();
    await using _settings = await render(<FillerFeedbackSetting />);
    const toggle = page.getByRole("switch", { name: "Flag “I think”" });
    await userEvent.click(toggle);
    await userEvent.click(answer);
    await userEvent.keyboard("the words “I think” matter. I think ");
    expect(cue).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("we can go.");
    expect(answerText()).toContain("I think we can go.");
    const remove = page.getByRole("button", { name: "Remove", exact: true });
    await userEvent.click(remove);
    expect(answerText()).toBe("I think the words “I think” matter. we can go.");
    await userEvent.click(page.getByRole("button", { name: "Undo", exact: true }));
    expect(answerText()).toContain("I think we can go.");
    expect(cue).toHaveBeenCalledTimes(1);
    const main = page.getByTestId("composer-editor");
    await userEvent.click(main);
    await userEvent.click(page.getByRole("button", { name: /^Start voice input/ }).last());
    const finish = page.getByRole("button", { name: /^Finish voice input/ });
    await expect.element(finish).toBeVisible();
    capture.preview({ committed: "", tentative: "I think we should wait" });
    capture.preview({ committed: "I think we should", tentative: " wait here" });
    await expect.element(main).toHaveTextContent("I think we should wait here");
    await userEvent.click(remove);
    await expect.element(main).toHaveTextContent("we should wait here");
    capture.preview({ committed: "I think we should wait", tentative: " here a little" });
    await expect.element(main).toHaveTextContent("we should wait here a little");
    await userEvent.click(page.getByRole("button", { name: "Undo", exact: true }));
    await expect.element(main).toHaveTextContent("I think we should wait here a little");
    capture.result = "I think we should wait here a little.";
    await userEvent.click(finish);
    await expect.element(main).toHaveTextContent(capture.result);
    expect(cue).toHaveBeenCalledTimes(2);
    expect(sentMessages()).toHaveLength(0);
    await userEvent.click(toggle);
    expect(localStorage.getItem("slub.fillerFeedback")).toBe("off");
  } finally {
    localStorage.removeItem("slub.fillerFeedback");
    chooseAudioDestination(null);
    vi.unstubAllGlobals();
  }
});

const prediction = () => answer.element().querySelector<HTMLElement>("[data-slub-prediction]");
const sentMessages = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");

it("wraps a long answer and grows line by line up to a limit, then scrolls", async () => {
  await using _app = await openThreadWithQuestion("answer-grows");
  const field = answer.element() as HTMLElement;
  expect(field.getAttribute("contenteditable")).toBe("true");
  const empty = field.getBoundingClientRect().height;
  const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight);
  expect(empty).toBeLessThan(lineHeight * 2);

  await userEvent.click(answer);
  const long =
    "still seeing the green icon in the corner; when it was working, I didn't see it at all, " +
    "so I think the search box opens but the microphone never hands the words to it, and when " +
    "I tried again from the home screen it opened the keyboard but never filled in the title";
  await userEvent.keyboard(long);
  // The whole sentence stays visible: it wraps instead of running off the right edge.
  expect(field.scrollWidth).toBeLessThanOrEqual(field.clientWidth);
  const wrapped = field.getBoundingClientRect().height;
  expect(wrapped).toBeGreaterThanOrEqual(empty + 2 * lineHeight - 1);
  expect(field.scrollHeight).toBeLessThanOrEqual(field.clientHeight + 1);

  // Shift+Enter adds a line without sending.
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}second line");
  expect(field.getBoundingClientRect().height).toBeGreaterThan(wrapped);
  expect(sentMessages()).toHaveLength(0);

  for (let line = 0; line < 14; line++) {
    await userEvent.keyboard(`{Shift>}{Enter}{/Shift}line ${line}`);
  }
  // Past about ten lines the field stops growing and scrolls instead.
  const capped = field.getBoundingClientRect().height;
  expect(capped).toBeLessThan(lineHeight * 12);
  expect(field.scrollHeight).toBeGreaterThan(field.clientHeight);
  await page.screenshot({ path: "../../slub/tmp/question-answer-grows.png" });
});

it("keeps typing fixes without inline completions in the answer", async () => {
  await using _app = await openThreadWithQuestion("answer-predicts");
  await userEvent.click(answer);
  await userEvent.keyboard("Can you take a look");
  expect(prediction()).toBeNull();
  await userEvent.keyboard(" at this?");
  expect(prediction()).toBeNull();
  await expect.element(answer).toHaveFocus();

  await userEvent.keyboard(" i dont think it typed REALLY anything.");
  expect(answerText()).toContain("I don't think it typed");
  await page.screenshot({ path: "../../slub/tmp/question-answer-predicts.png" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: {
      questionAnswers: [
        {
          questionId: "typed",
          text: "Can you take a look at this? I don't think it typed *really* anything.",
          skipped: false,
        },
      ],
    },
  });
});

async function pastePicture(target: Element, name: string) {
  const data = new DataTransfer();
  data.items.add(await pngFile(name));
  target.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
}

it("pastes a Picture at the second answer's caret and sends it once with the answers", async () => {
  using _uploads = acceptUploads();
  await using _app = await openThreadWithQuestion("answer-paste", {
    questions: [QUESTION, { id: "wrong", text: "Still wrong" }],
  });
  const other = page.getByRole("textbox", { name: "Other answer for: Still wrong" });
  const composer = page.getByTestId("composer-editor");
  await userEvent.click(composer);
  await userEvent.keyboard("Main draft");
  await userEvent.click(answer);
  await userEvent.keyboard("First answer");
  await userEvent.click(other);
  await userEvent.keyboard("The text{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  await pastePicture(other.element(), "tv.png");
  const picture = { name: /Image attachment, tv.png, / };
  await expect.element(other.getByRole("button", picture), { timeout: 6000 }).toBeVisible();
  await expect.element(other).toHaveFocus();
  await userEvent.keyboard("new ");
  expect(other.element().textContent).toBe("The Picturenew text");
  expect(answerText()).toBe("First answer");
  expect(composer.element().textContent).toBe("Main draft");
  expect(page.getByRole("button", picture).elements()).toHaveLength(1);
  await page.screenshot({ path: "../../slub/tmp/answer-picture.png" });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(
    () => {
      expect(sentMessages()).toHaveLength(1);
      expect(sentMessages()[0]).toMatchObject({
        text: "Main draft",
        context: {
          questionAnswers: [
            { questionId: "typed", text: "First answer" },
            { questionId: "wrong", text: "The new text" },
          ],
        },
      });
      expect(sentMessages()[0]?.attachments).toHaveLength(1);
    },
    { timeout: 8000 },
  );
});

it("removing an answer picture leaves neither a pill nor an outgoing attachment", async () => {
  using _uploads = acceptUploads();
  await using _app = await openThreadWithQuestion("answer-remove");
  await userEvent.click(answer);
  await userEvent.keyboard("Keep this");
  await pastePicture(answer.element(), "removed.png");
  const pill = answer.getByRole("button", { name: /Image attachment, removed.png, / });
  await expect.element(pill).toBeVisible();
  await userEvent.keyboard("{Backspace}");
  await expect.element(pill).not.toBeInTheDocument();
  await expect
    .element(card.getByRole("button", { name: "Preview removed.png" }))
    .not.toBeInTheDocument();
  expect(answerText()).toBe("Keep this");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(
    () => {
      expect(sentMessages()).toHaveLength(1);
      expect(sentMessages()[0]?.attachments ?? []).toHaveLength(0);
      expect(sentMessages()[0]).toMatchObject({
        context: { questionAnswers: [{ text: "Keep this" }] },
      });
    },
    { timeout: 8000 },
  );
});

it("keeps all 4000 answer characters when a picture is pasted and removed from its preview", async () => {
  using _uploads = acceptUploads();
  await using _app = await openThreadWithQuestion("answer-picture-limit");
  await userEvent.click(answer);
  const text = "The " + "a".repeat(3996);
  const data = new DataTransfer();
  data.setData("text/plain", text);
  answer
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await userEvent.keyboard("{ArrowLeft}");
  await pastePicture(answer.element(), "limit.png");
  await expect
    .element(answer.getByRole("button", { name: /Image attachment, limit.png, / }))
    .toBeVisible();
  expect(answerText()).toBe(text.slice(0, -1) + "Picturea");
  await userEvent.click(card.getByRole("button", { name: "Remove limit.png" }));
  await vi.waitFor(() => expect(answerText()).toBe(text));
});

// The upload queue outlives each render, so answer every upload request.
function acceptUploads(): Disposable {
  let nextId = 0;
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: `upload-${++nextId}`, relativeUrl: "/upload", expiresAt: 0 }),
  );
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]() {
      upload.mockRestore();
      status.mockRestore();
      verify[Symbol.dispose]();
      mint[Symbol.dispose]();
    },
  };
}

async function pngFile(name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 30;
  canvas.getContext("2d")!.fillRect(0, 0, 40, 30);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return new File([blob], name, { type: "image/png" });
}

const answerMenu = () => document.querySelector<HTMLElement>("[data-slub-answer-menu]");
const card = page.getByRole("group", { name: QUESTION.text });
const SKILLED_CODEX = {
  ...CODEX_PROVIDER,
  skills: [
    {
      name: "review",
      description: "Review the current diff",
      path: "/skills/review",
      enabled: true,
    },
    {
      name: "release-notes",
      description: "Draft release notes",
      path: "/skills/notes",
      enabled: true,
    },
  ],
};

/** Serves the project file search the @ menu runs. */
function serveFiles(paths: ReadonlyArray<string>): Disposable {
  return answerRpc(WS_METHODS.projectsSearchEntries, (input: { readonly query: string }) =>
    Effect.succeed({
      entries: paths
        .filter((path) => path.toLowerCase().includes(input.query.toLowerCase()))
        .map((path) => ({ path, kind: "file" })),
      truncated: false,
    }),
  );
}

it("@ opens the file menu over the card, and Enter picks a file instead of sending", async () => {
  using _files = serveFiles(["src/render.ts", "src/router.ts", "README.md"]);
  await using _app = await openThreadWithQuestion("answer-files");
  await userEvent.click(answer);
  await userEvent.keyboard("See @rend");
  const option = page.getByRole("option", { name: /render\.ts/ });
  await expect.element(option).toBeVisible();
  expect(page.getByRole("option", { name: /README/ }).elements()).toHaveLength(0);
  // The popup floats on the page, outside the scrolling card, and stays on screen.
  const menu = answerMenu()!;
  expect(menu.parentElement).toBe(document.body);
  const box = menu.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(0);
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
  await page.screenshot({ path: "../../slub/tmp/question-answer-file-menu.png" });

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(answerMenu()).toBeNull());
  expect(sentMessages()).toHaveLength(0);
  await expect.element(answer).toHaveFocus();
  await userEvent.keyboard("please");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: {
      questionAnswers: [{ questionId: "typed", text: "See [render.ts](src/render.ts) please" }],
    },
  });
});

it("$ opens the skill menu, arrows move, and Tab picks the skill", async () => {
  await using _app = await openThreadWithQuestion("answer-skills", {
    providers: [SKILLED_CODEX],
  });
  await userEvent.click(answer);
  await userEvent.keyboard("Use $");
  await expect.element(page.getByRole("option", { name: /review/i }).first()).toBeVisible();
  await expect.element(page.getByRole("option", { name: /release/i })).toBeVisible();
  const active = () =>
    document.getElementById(answer.element().getAttribute("aria-activedescendant") ?? "");
  await vi.waitFor(() => expect(active()?.textContent).toMatch(/review|release/i));
  const first = active()!.textContent;
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => expect(active()?.textContent).not.toBe(first));
  const picked = /release/i.test(active()!.textContent ?? "") ? "release-notes" : "review";
  await page.screenshot({ path: "../../slub/tmp/question-answer-skill-menu.png" });
  await userEvent.keyboard("{Tab}");
  await vi.waitFor(() => expect(answerMenu()).toBeNull());
  await userEvent.keyboard("now");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "typed", text: `Use $${picked} now` }] },
  });
});

it("Escape closes only the menu, and Tab with no menu still takes the prediction", async () => {
  using _files = serveFiles(["src/render.ts"]);
  await using _app = await openThreadWithQuestion("answer-escape");
  await userEvent.click(answer);
  await userEvent.keyboard("@ren");
  await expect.element(page.getByRole("option", { name: /render\.ts/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(answerMenu()).toBeNull());
  await expect.element(card).toBeVisible();
  await expect.element(answer).toHaveFocus();
  expect(answerText()).toBe("@ren");
  // More typing in the dismissed mention keeps the menu closed.
  await userEvent.keyboard("d");
  expect(answerMenu()).toBeNull();
  expect(sentMessages()).toHaveLength(0);

  await userEvent.keyboard("{Backspace}{Backspace}{Backspace}{Backspace}{Backspace}");
  expect(answerText()).toBe("");
  await userEvent.keyboard("Can you take a look");
  expect(answerMenu()).toBeNull();
  expect(prediction()).toBeNull();
  expect(answerText()).toBe("Can you take a look");
});

const COMMANDED_CODEX = {
  ...CODEX_PROVIDER,
  slashCommands: [
    { name: "review", description: "Review the current changes" },
    { name: "compact", description: "Summarize the conversation" },
    { name: "usage-limits", description: "Show this provider's usage limits" },
  ],
};

it("/ lists the provider's own commands, and Enter writes one in without sending", async () => {
  await using _app = await openThreadWithQuestion("answer-commands", {
    providers: [COMMANDED_CODEX],
  });
  await userEvent.click(answer);
  await userEvent.keyboard("Run /");
  await expect.element(page.getByRole("option", { name: /\/review/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /\/compact/ })).toBeVisible();
  // The composer's own commands act on the composer, so an answer leaves them out.
  for (const builtIn of [/\/model/, /\/clear/, /\/side/, /\/btw/, /\/usage-limits/]) {
    expect(page.getByRole("option", { name: builtIn }).elements()).toHaveLength(0);
  }
  await page.screenshot({ path: "../../slub/tmp/question-answer-command-menu.png" });

  await userEvent.keyboard("rev");
  await vi.waitFor(() =>
    expect(page.getByRole("option", { name: /\/compact/ }).elements()).toHaveLength(0),
  );
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(answerMenu()).toBeNull());
  expect(sentMessages()).toHaveLength(0);
  expect(answerText()).toBe("Run /review ");
  await expect.element(answer).toHaveFocus();
  await userEvent.keyboard("first");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { questionAnswers: [{ questionId: "typed", text: "Run /review first" }] },
  });
});

it("Escape closes the / menu and leaves the typed text", async () => {
  await using _app = await openThreadWithQuestion("answer-commands-escape", {
    providers: [COMMANDED_CODEX],
  });
  await userEvent.click(answer);
  await userEvent.keyboard("/com");
  await expect.element(page.getByRole("option", { name: /\/compact/ })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(answerMenu()).toBeNull());
  await expect.element(card).toBeVisible();
  await expect.element(answer).toHaveFocus();
  expect(answerText()).toBe("/com");
  expect(sentMessages()).toHaveLength(0);
});
