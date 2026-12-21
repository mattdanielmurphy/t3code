import { createMemoryHistory } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { serializeEditorDoc } from "../../web/src/composer-rich-text-doc";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { formatInlineContextReference } from "../../web/src/lib/composerContextReferences";
import { threadContextReference } from "../../web/src/lib/composerContextRecords";
import { useComposerDraftStore } from "../../web/src/composerDraftStore";
import { newThreadBriefPrompt } from "../newThreadContract";
import {
  trackRpcRequestSent,
  acknowledgeRpcRequest,
  subscribeSlowRpcAckRequests,
} from "../../web/src/rpc/requestLatencyState";
import { requestNewThread } from "../newThreadClient";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  emitThreadEvent,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { setTypingHoldTimingsForTests } from "../typingHold";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock("../newThreadClient", () => ({ requestNewThread: vi.fn() }));

beforeEach(() => {
  appAtomRegistry.reset();
  setTypingHoldTimingsForTests({ graceMs: 400, typingIdleMs: 1_200, maxMs: 20_000 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  setTypingHoldTimingsForTests();
});

async function openIdleThread(
  name: string,
  assistant?: string,
  editFixture?: {
    readonly original?: string;
    readonly update?: (
      thread: ReturnType<typeof threadWithHistory>,
    ) => ReturnType<typeof threadWithHistory>;
    readonly holdCommand?: NonNullable<Parameters<typeof installFakeEnvironment>[1]>["holdCommand"];
  },
) {
  const thread = threadWithHistory(name, 1);
  const other = threadWithHistory(name + "-other", 1);
  const fixture = {
    ...thread,
    items: thread.items.map((item) =>
      item.type === "user_message"
        ? { ...item, text: editFixture?.original ?? "Move the rehearsal to Friday afternoon." }
        : assistant && item.type === "assistant_message"
          ? { ...item, text: assistant }
          : item,
    ),
  };
  const environment = installFakeEnvironment([editFixture?.update?.(fixture) ?? fixture, other], {
    acceptCommands: true,
    ...(editFixture?.holdCommand ? { holdCommand: editFixture.holdCommand } : {}),
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1080, 720);
  const app = await render(<AppRoot router={router} />, { router: false });
  return { app, environment, router, other, thread: fixture };
}

const sentMessages = () =>
  dispatchedCommands().flatMap((command) => (command.type === "message.dispatch" ? [command] : []));

const editor = page.getByTestId("composer-editor");
const prediction = () => editor.element().querySelector<HTMLElement>("[data-slub-prediction]");

it("keeps the preview out of the document and the dispatched message", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment } = await openIdleThread("prediction-send");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Can you take a look");
  expect(prediction()?.dataset.slubPrediction).toBe(" at this?");
  expect(editor.element().textContent).toBe("Can you take a look");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Can you take a look");
  expect(prediction()).toBeNull();
});

it("dismisses, accepts with Tab, and undoes the suffix separately", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment } = await openIdleThread("prediction-keys");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Can you take a lo{Escape}");
  expect(prediction()).toBeNull();
  await userEvent.keyboard("o");
  expect(prediction()?.dataset.slubPrediction).toBe("k at this?");
  expect(prediction()?.getAttribute("aria-keyshortcuts")).toBe("Tab Shift+Tab Alt+Tab");
  await userEvent.keyboard("{Tab}");
  expect(editor.element().textContent).toBe("Can you take a look ");
  expect(prediction()?.dataset.slubPrediction).toBe("at this?");
  await userEvent.keyboard("{Tab}");
  expect(editor.element().textContent).toBe("Can you take a look at ");
  expect(prediction()?.dataset.slubPrediction).toBe("this?");
  await userEvent.keyboard("{Tab}");
  expect(editor.element().textContent).toBe("Can you take a look at this?");
  expect(prediction()).toBeNull();
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(editor.element().textContent).toBe("Can you take a look at ");
});

it("drops stale hints on movement and accepts the visible suffix by touch", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment } = await openIdleThread("prediction-touch");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Please let me kn");
  const stale = prediction()!;
  expect(stale).not.toBeNull();
  await userEvent.keyboard("{ArrowLeft}");
  expect(prediction()).toBeNull();
  stale.click();
  expect(editor.element().textContent).toBe("Please let me kn");
  await userEvent.keyboard("{ArrowRight}o");
  await userEvent.click(prediction()!);
  expect(editor.element().textContent).toBe("Please let me know when it's done.");
});

it("uses the open thread's wording and drops it when the composer switches threads", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment, router, other } = await openIdleThread("prediction-context");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Could we move the reh");
  expect(prediction()?.dataset.slubPrediction).toBe("earsal to Friday afternoon.");
  await page.screenshot({ path: "../../slub/tmp/predictive.png" });
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: other.id },
  });
  await expect.element(page.getByText(`Answer 0 for ${other.id}.`)).toBeVisible();
  expect(prediction()).toBeNull();
  await userEvent.click(editor);
  await userEvent.keyboard("Could we move the reh");
  expect(prediction()).toBeNull();
});

it("holds an interrupted contraction without needing a two-character suggestion", async () => {
  const { app, environment } = await openIdleThread("prediction-guard");
  await using _app = app;
  using _environment = environment;
  const draft =
    "It's really bad compared to Cotypist. Not nearly enough completions; too slow, and the completions aren";
  await userEvent.click(editor);
  await userEvent.keyboard(draft);
  expect(prediction()).toBeNull();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(/Held back: looked unfinished/)).toBeVisible();
  expect(editor.element().textContent).toBe(draft);
  expect(sentMessages()).toHaveLength(0);
  await userEvent.keyboard("t great{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe(draft + "'t great");
  expect(sentMessages()).toHaveLength(1);
});

it("still protects a dismissed suggestion and honors a second deliberate Enter", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment } = await openIdleThread("prediction-confirm");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Those weren{Escape}{Enter}");
  await expect.element(page.getByText(/Held back: looked unfinished/)).toBeVisible();
  expect(prediction()).toBeNull();
  expect(editor.element().textContent).toBe("Those weren");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Those weren");
});

it("corrects typed prose, keeps technical words literal and sends Markdown emphasis", async () => {
  const { app, environment } = await openIdleThread("prediction-prose");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("im sure i dont need the API. thats REALLY good! ");
  expect(editor.element().textContent).toContain("I'm sure I don't need the API. That's");
  await userEvent.keyboard("`dont NEED` and i cant{Enter}");
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("I'm sure I don't need the API. That's *really* good! `dont NEED` and I can't");
});

it("reverts a finished spelling once and remembers the rejection", async () => {
  const correct = vi.fn(async (word: string) => (word === "absoltute" ? "absolute" : ""));
  vi.stubGlobal("slubSentence", { complete: async () => "", correct });
  try {
    const { app, environment } = await openIdleThread("spelling");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An absoltute ");
    await expect.poll(() => editor.element().textContent).toBe("An absolute ");
    await userEvent.keyboard("{Backspace}");
    expect(editor.element().textContent).toBe("An absoltute");
    await userEvent.keyboard(" absoltute ");
    expect(editor.element().textContent).toBe("An absoltute absoltute ");
    await userEvent.keyboard("{Backspace}");
    expect(editor.element().textContent).toBe("An absoltute absoltute");
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  ["plain", "{Enter}", ""],
  ["command", "{Meta>}{Enter}{/Meta}", ""],
  ["control", "{Control>}{Enter}{/Control}", ""],
  ["period", "{Enter}", "."],
  ["button", "click", ""],
  ["period-button", "click", "."],
])("finishes the last word before sending via %s", async (name, keys, period) => {
  const { app, environment } = await openIdleThread("final-" + name);
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("thats REALLY" + period);
  if (period) expect(editor.element().textContent).not.toContain("REALLY");
  if (keys === "click") {
    await userEvent.click(
      editor.element().closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!,
    );
  } else await userEvent.keyboard(keys);
  await expect
    .poll(() => sentMessages()[0]?.text, { timeout: 15000 })
    .toBe("That's *really*" + period);
});

it("includes short words inside a typed phrase, gives capitalized names their casing and keeps acronyms", async () => {
  const { app, environment } = await openIdleThread("caps-phrase");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard(
    "For WORDS it is THAT easy. A word OR A SENTENCE FRAGMENT in UI UX HUD API NASA AI US HDMI. Ask MATT if OPUS can TRY{Enter}",
  );
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe(
      "For *words* it is *that* easy. A word **or a sentence fragment** in UI UX HUD API NASA AI US HDMI. Ask *Matt* if *Opus* can *try*",
    );
});

it("keeps pasted capitals literal and undoes only the latest automatic emphasis", async () => {
  const { app, environment } = await openIdleThread("caps-undo");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const data = new DataTransfer();
  data.setData("text/plain", "Leave WORDS OR A ");
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await expect.element(editor).toHaveTextContent("Leave WORDS OR A");
  await userEvent.keyboard("SENTENCE and OR A TEST ");
  expect(editor.element().textContent).toContain("Leave WORDS OR A sentence and or a test");
  await userEvent.keyboard("{Backspace}{Enter}");
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("Leave WORDS OR A *sentence* and OR A TEST");
});

it("uses sentence context for ambiguous capitals and keeps names, code and immediate undo", async () => {
  const { app, environment } = await openIdleThread("contextual-capitals", "Try RainCoat here.");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  const draft = () => serializeEditorDoc(tiptap.state.doc).value;

  await userEvent.keyboard("Guess WHO ");
  expect(draft()).toBe("Guess *who* ");
  await userEvent.keyboard("{Backspace}");
  expect(draft()).toBe("Guess WHO");
  await userEvent.keyboard(
    ". WHO issued guidance. Get some REST. Use the REST API. Ask IT. Fix IT. Help US. The US office. The CHECKMARK and RAINCOAT. A TEACUP and `guess WHO`.{Enter}",
  );
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe(
      "Guess WHO. WHO issued guidance. Get some *rest*. Use the REST API. Ask IT. Fix *it*. Help *us*. The US office. The *checkmark* and RAINCOAT. *A teacup* and `guess WHO`.",
    );
});

it("emphasizes a directly typed word after fixing it with Backspace, at a boundary or send", async () => {
  const { app, environment } = await openIdleThread("corrected-caps");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Go MAXMIU");
  await userEvent.keyboard("{Backspace}{Backspace}{Backspace}");
  expect(text()).toBe("Go MAX");
  await userEvent.keyboard("IMUM ");
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  const draft = () => serializeEditorDoc(tiptap.state.doc).value;
  expect(draft()).toBe("Go *maximum* ");
  await userEvent.keyboard("{Backspace}");
  expect(draft()).toBe("Go MAXIMUM");
  await userEvent.keyboard(" ");
  expect(draft()).toBe("Go MAXIMUM ");
  await userEvent.keyboard("MAXIMUM!{Backspace}{Backspace}");
  expect(draft()).toBe("Go MAXIMUM MAXIMU");
  await userEvent.keyboard(" and MAXMIU{Backspace}{Backspace}{Backspace}IMUM");
  await userEvent.click(
    editor.element().closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!,
  );
  await expect.poll(() => sentMessages()[0]?.text).toBe("Go MAXIMUM MAXIMU and *maximum*");
});

it("keeps existing capitals and manual italics through Backspace edits", async () => {
  const { app, environment } = await openIdleThread("literal-caps-edits");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  const draft = () => serializeEditorDoc(tiptap.state.doc).value;
  const data = new DataTransfer();
  data.setData("text/plain", "Go MAXMIU");
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await userEvent.keyboard("{Backspace}{Backspace}{Backspace}IMUM ");
  expect(draft()).toBe("Go MAXIMUM ");
  await userEvent.keyboard("MAXMIU{ArrowLeft}{ArrowRight}{Backspace}{Backspace}{Backspace}IMUM ");
  expect(draft()).toBe("Go MAXIMUM MAXIMUM ");
  tiptap.commands.toggleItalic();
  await userEvent.keyboard("MAXIMUM{Backspace}");
  expect(draft()).toBe("Go MAXIMUM MAXIMUM *MAXIMU*");
});

it("includes emphatic punctuation and leaves sentence punctuation outside on send", async () => {
  const { app, environment } = await openIdleThread("emphatic-punctuation");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard(
    "You did WHAT?! SERIOUSLY?! i said TODAY, not tomorrow. Did you mean TODAY? REALLY? Go NOW!! API?!{Enter}",
  );
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe(
      "You did *what?!* *Seriously?!* I said *today*, not tomorrow. Did you mean *today*? *Really?* Go *now!!* API?!",
    );
});

it("restores the original capitals through compounded punctuation", async () => {
  const { app, environment } = await openIdleThread("emphatic-backspace");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Did you mean TODAY?!{Backspace} NOW!{Backspace}{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Did you mean TODAY NOW");
});

it("formats on punctuation and restores capitals before ordinary deletion", async () => {
  const { app, environment } = await openIdleThread("punctuation-edit");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("hello {Backspace}");
  expect(text()).toBe("Hello");
  await userEvent.keyboard(" one OF ");
  expect(text()).toBe("Hello one of ");
  await userEvent.keyboard("those REALLY…");
  expect(text()).toBe("Hello one of those really…");
  await userEvent.keyboard("{Backspace}{Backspace} NOW!");
  // The editor can reveal Markdown markers at the caret. Check the actual draft.
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  expect(serializeEditorDoc(tiptap.state.doc).value).toBe("Hello one *of* those REALL *now!*");
  await userEvent.keyboard("{Backspace}{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Hello one *of* those REALL NOW");
});

it("keeps explicit Undo available for an intended acronym", async () => {
  const { app, environment } = await openIdleThread("emphasis-undo");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("One OF,");
  expect(text()).toBe("One of,");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(text()).toBe("One OF");
  await userEvent.keyboard(", on OF. WORD.txt{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("One OF, on OF. WORD.txt");
});

it("finishes emphasis before a hard break, punctuation and final submission", async () => {
  const { app, environment } = await openIdleThread("final-break");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard(
    "This is REALLY{Shift>}{Enter}{/Shift}good, RIGHT? i dont. This is GOOD.{Shift>}{Enter}{/Shift}it WORKS, yes{Enter}",
  );
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("This is *really*\nGood, *right*? I don't. This is *good*.\nIt *works*, yes");
});

it("finishes a last typo when Enter overtakes the system correction", async () => {
  const pending = Promise.withResolvers<string>();
  vi.stubGlobal("slubSentence", {
    complete: async () => "",
    correct: (word: string) => (word === "thigns" ? pending.promise : Promise.resolve("")),
  });
  try {
    const { app, environment } = await openIdleThread("spelling-final");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("i need those thigns");
    editor
      .element()
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    pending.resolve("things");
    await expect.poll(() => sentMessages()[0]?.text).toBe("I need those things");
    expect(sentMessages()).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("undoes only the typed correction and allows the original spelling", async () => {
  const { app, environment } = await openIdleThread("prediction-undo-prose");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("dont ");
  expect(editor.element().textContent).toBe("Don't ");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(editor.element().textContent).toBe("dont");
  await userEvent.keyboard(" ");
  expect(editor.element().textContent).toBe("dont ");
});

it("leaves file names and commands alone and finishes a word on click", async () => {
  const { app, environment } = await openIdleThread("prediction-prose-click");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard(
    "git status{Shift>}{Enter}{/Shift}foo.ts WORD.txt is REALLY good. wasnt",
  );
  const button = editor
    .element()
    .closest("form")!
    .querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await userEvent.click(button);
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("git status\nfoo.ts WORD.txt is *really* good. Wasn't");
});

it("keeps a local sentence ahead of typing and ignores results after dismissal", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const model = Promise.withResolvers<string>();
  const next = Promise.withResolvers<string>();
  const firstPrompt = "When the window moves";
  const complete = vi.fn(async (text: string) => {
    if (text === firstPrompt) return model.promise;
    if (text === "Please check the audio") return next.promise;
    return "";
  });
  vi.stubGlobal("slubSentence", { complete });
  try {
    const { app, environment } = await openIdleThread("sentence-model");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard(firstPrompt + " to");
    await expect.poll(() => complete.mock.calls.some(([text]) => text === firstPrompt)).toBe(true);
    model.resolve(" to the second display, keep it centered.");
    await expect
      .poll(() => prediction()?.dataset.slubPrediction)
      .toBe(" the second display, keep it centered.");
    await userEvent.keyboard(" the{Shift>}{Tab}{/Shift}");
    expect(editor.element().textContent).toBe(
      "When the window moves to the second display, keep it centered.",
    );
    await userEvent.keyboard("{Meta>}a{/Meta}{Backspace}Please check the audio ");
    await expect
      .poll(() => complete.mock.calls.some(([text]) => text === "Please check the audio"))
      .toBe(true);
    await userEvent.keyboard("{Escape}");
    next.resolve(" before we start recording.");
    await next.promise;
    expect(prediction()).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the same sentence as a fast typist crosses the space after 'I want to'", async () => {
  vi.stubEnv("VITE_TEST_COMPLETIONS", "1");
  const { app, environment } = await openIdleThread("prediction-matching-space");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("meanwhile, I want to");
  const suffix = prediction()?.dataset.slubPrediction;
  expect(suffix).toMatch(/^ be able to do this on my /);
  for (const [index, character] of [..." be "].entries()) {
    await userEvent.keyboard(character);
    expect(prediction()?.dataset.slubPrediction).toBe(suffix!.slice(index + 1));
  }
  const typed = editor.element().textContent;
  expect(typed).toMatch(/I want to be $/);
  await userEvent.keyboard("{Alt>}{Tab}{/Alt}");
  expect(editor.element().textContent).toBe(typed + suffix!.slice(4));
});

// Spelling memory. Each test uses its own made-up words: put-backs last for the whole session.
function spellingHelper(
  fixes: Record<string, string>,
  learnsOn?: (word: string, uses: number) => boolean,
) {
  const uses = new Map<string, number>();
  const remember = vi.fn(async (action: string, word: string) => {
    if (action !== "used") return false;
    uses.set(word, (uses.get(word) ?? 0) + 1);
    return learnsOn?.(word, uses.get(word)!) ?? false;
  });
  const correct = vi.fn(async (word: string) => fixes[word] ?? "");
  vi.stubGlobal("slubSentence", { complete: async () => "", correct, remember });
  const calls = (action: string) =>
    remember.mock.calls.filter(([name]) => name === action).map(([, word]) => word);
  return { remember, calls };
}
const text = () => editor.element().textContent;

it("uses names from the visible conversation without teaching them to the system", async () => {
  const helper = spellingHelper({ drumforge: "drumroll" });
  try {
    const { app, environment } = await openIdleThread(
      "thread-name",
      "Try DrumForge with the new pack.",
    );
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("Open drumforge ");
    expect(text()).toBe("Open DrumForge ");
    expect(helper.calls("used")).not.toContain("drumforge");
    await userEvent.keyboard("{Meta>}z{/Meta} and drumforge ");
    expect(text()).toBe("Open drumforge and drumforge ");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rechecks owned words, leaves possessives alone and remembers a declined phrase", async () => {
  const { app, environment } = await openIdleThread("later-context");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("its ");
  expect(text()).toBe("Its ");
  await userEvent.keyboard("been ");
  expect(text()).toBe("It's been ");
  await userEvent.keyboard("{Backspace} and its been with its owner. Its going to ");
  expect(text()).toBe("Its been and its been with its owner. It's going to ");
});

it("leaves pasted prefixes and code alone when later words arrive", async () => {
  const { app, environment } = await openIdleThread("no-paste-review");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const data = new DataTransfer();
  data.setData("text/plain", "I wonder if its ");
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await userEvent.keyboard("been good. \x60its been ");
  expect(text()).toBe("I wonder if its been good. \x60its been \x60");
});

it("emphasizes ordinary capitals inside a draft without eating the following words", async () => {
  const { app, environment } = await openIdleThread("mid-draft-caps");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("This should work.");
  const view = (editor.element() as HTMLElement & { editor: Editor }).editor;
  view.commands.setTextSelection("This should ".length + 1);
  await userEvent.keyboard("NOT ");
  expect(serializeEditorDoc(view.state.doc).value).toBe("This should *not* work.");
  view.commands.setTextSelection(view.state.doc.content.size - 1);
  await userEvent.keyboard(" Maybe SHE is SOMEWHAT sure about HDMI.{Enter}");
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("This should *not* work. Maybe *she* is *somewhat* sure about HDMI.");
});

it("puts back the exact laughter shortcut when its trailing space is deleted", async () => {
  const { app, environment } = await openIdleThread("emoji-shortcut");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  let draft = "";
  for (const [key, reaction] of [
    ["lol", "😂"],
    ["LMFAO", "🤣"],
    ["LOL", "😂"],
    ["lmfao", "🤣"],
  ] as const) {
    await userEvent.keyboard(key + " ");
    expect(text()).toBe(draft + reaction + " ");
    await userEvent.keyboard("{Backspace}");
    expect(text()).toBe(draft + key);
    await userEvent.keyboard(" ");
    draft += key + " ";
    expect(text()).toBe(draft);
  }
});

it("respects an explicitly undone abbreviation while still expanding other phrases", async () => {
  const { app, environment } = await openIdleThread("undo-shortcut");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("iirc ");
  expect(text()).toBe("If I recall correctly ");
  await userEvent.keyboard("{Meta>}z{/Meta} and iirc but imo ");
  expect(text()).toBe("iirc and iirc but in my opinion ");
});

it("hints at a shorthand only while the complete phrase is at the caret", async () => {
  const { app, environment } = await openIdleThread("shortcut-hint");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("If I recall correctly ");
  const hints = () => editor.element().querySelectorAll('[data-slub-shortcut="iirc"]');
  expect(hints()).toHaveLength(4);
  await userEvent.keyboard("w");
  expect(hints()).toHaveLength(0);
  await userEvent.keyboard("e did{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("If I recall correctly we did");
});

it("remembers a word put back with Backspace, and counts its later uses", async () => {
  const helper = spellingHelper({ wurdone: "wordone" });
  try {
    const { app, environment } = await openIdleThread("spelling-backspace");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdone ");
    await expect.poll(text).toBe("An wordone ");
    expect(helper.calls("putBack")).toEqual([]);
    await userEvent.keyboard("{Backspace}");
    expect(text()).toBe("An wurdone");
    expect(helper.calls("putBack")).toEqual(["wurdone"]);
    // Typed again, it stands. The put back was its first use; each later finished word is one more
    // ("wurdone." then a space is one use, and the space after the put-back word is none).
    await userEvent.keyboard(" wurdone. wurdone ");
    expect(text()).toBe("An wurdone wurdone. wurdone ");
    await expect
      .poll(() => helper.calls("used").filter((word) => word === "wurdone"))
      .toHaveLength(2);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(helper.calls("used").filter((word) => word === "wurdone")).toHaveLength(2);
    expect(helper.calls("putBack")).toEqual(["wurdone"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("remembers a word put back with Undo", async () => {
  const helper = spellingHelper({ wurdtwo: "wordtwo" });
  try {
    const { app, environment } = await openIdleThread("spelling-undo");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdtwo ");
    await expect.poll(text).toBe("An wordtwo ");
    await userEvent.keyboard("{Meta>}z{/Meta}");
    expect(text()).toBe("An wurdtwo");
    // Still at the end of the word: the put back is settled once the caret moves on.
    expect(helper.calls("putBack")).toEqual([]);
    await userEvent.keyboard(" is fine wurdtwo ");
    expect(text()).toBe("An wurdtwo is fine wurdtwo ");
    expect(helper.calls("putBack")).toEqual(["wurdtwo"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("remembers a word changed back by hand, in place", async () => {
  const helper = spellingHelper({ wurdthree: "wordthree" });
  try {
    const { app, environment } = await openIdleThread("spelling-by-hand");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdthree and more ");
    await expect.poll(text).toBe("An wordthree and more ");
    // Back into the word: replace the changed letter, then carry on at the end.
    await userEvent.keyboard("{ArrowLeft>17/}{Backspace}u");
    expect(text()).toBe("An wurdthree and more ");
    // The caret is still inside the word, so nothing is settled yet.
    expect(helper.calls("putBack")).toEqual([]);
    await userEvent.keyboard("{End}");
    expect(helper.calls("putBack")).toEqual(["wurdthree"]);
    await userEvent.keyboard("wurdthree ");
    expect(text()).toBe("An wurdthree and more wurdthree ");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("remembers a word deleted and typed again where it was changed", async () => {
  const helper = spellingHelper({ wurdfour: "wordfour" });
  try {
    const { app, environment } = await openIdleThread("spelling-retyped");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdfour x");
    await expect.poll(text).toBe("An wordfour x");
    // Ordinary Backspaces (the fix is no longer the last thing typed), then the word again.
    await userEvent.keyboard("{Backspace>10/}");
    expect(text()).toBe("An ");
    await userEvent.keyboard("wurdfour ");
    expect(text()).toBe("An wurdfour ");
    expect(helper.calls("putBack")).toEqual(["wurdfour"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("learns nothing from a typo that is simply fixed again", async () => {
  const helper = spellingHelper({ wurdfive: "wordfive" });
  try {
    const { app, environment } = await openIdleThread("spelling-typo");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdfive and wurdfive again ");
    await expect.poll(text).toBe("An wordfive and wordfive again ");
    // Deleting a fixed word and writing something else there is not a put back either.
    await userEvent.keyboard("{Backspace>15/}other words ");
    expect(text()).toBe("An wordfive and other words ");
    expect(helper.calls("putBack")).toEqual([]);
    expect(helper.calls("used")).not.toContain("wurdfive");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("says so when the third use teaches the Mac a word, with a way back", async () => {
  const helper = spellingHelper(
    { wurdsix: "wordsix" },
    (word, uses) => word === "wurdsix" && uses === 2,
  );
  try {
    const { app, environment } = await openIdleThread("spelling-learned");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("An wurdsix ");
    await expect.poll(text).toBe("An wordsix ");
    await userEvent.keyboard("{Backspace} wurdsix ");
    await expect.element(page.getByText("Learned “wurdsix”")).not.toBeInTheDocument();
    await userEvent.keyboard("wurdsix ");
    await expect.element(page.getByText("Learned “wurdsix”")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Undo", exact: true }));
    await expect.poll(() => helper.calls("undo")).toEqual(["wurdsix"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the Mac's capitals on Backspace without learning a rejection", async () => {
  const helper = spellingHelper({ macos: "macOS", github: "GitHub" });
  try {
    const { app, environment } = await openIdleThread("spelling-capitals");
    await using _app = app;
    using _environment = environment;
    await userEvent.click(editor);
    await userEvent.keyboard("macos runs it. github ");
    await expect.poll(text).toBe("macOS runs it. GitHub ");
    await userEvent.keyboard("{Backspace}");
    expect(text()).toBe("macOS runs it. GitHub");
    expect(helper.calls("putBack")).toEqual([]);
    await userEvent.keyboard(" and github on macos ");
    await expect.poll(text).toBe("macOS runs it. GitHub and GitHub on macOS ");
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["Send comment", "New thread"])("sent messages preserve history via %s", async (action) => {
  const { app, environment } = await openIdleThread(
    "sent-" + action.replaceAll(" ", "-"),
    "Keep this answer.",
  );
  await using _app = app;
  using _environment = environment;
  const comment = action === "Send comment";
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button(comment ? "Comment on message" : "Edit message").click();
  const field = page.getByTestId("sent-message-editor");
  await field.click();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}Try Monday.");
  await button(action).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  if (action === "New thread") {
    await expect.element(editor).toHaveTextContent("Try Monday.");
    expect(sentMessages()).toHaveLength(0);
    return;
  }
  await expect.element(page.getByText("Keep this answer.")).toBeInTheDocument();
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe("> Move the rehearsal to Friday afternoon.\n\nTry Monday.");
});

const sentEditButton = (name: string) => page.getByRole("button", { name, exact: true });

async function saveSentEdit(replacement: string) {
  await sentEditButton("Edit message").click();
  await page.getByTestId("sent-message-editor").click();
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}" + replacement);
  await sentEditButton("Save").click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
}

it("saves a sent edit in place and hides its pending and delivered steering rows", async () => {
  const { app, environment, thread } = await openIdleThread("sent-in-place", "Keep this answer.", {
    original:
      "Keep the recording private. Call Sam first. Move Friday to noon. Leave a note. Thank everyone.",
    update: (thread) => ({
      ...thread,
      runs: thread.runs.map((run) => ({ ...run, status: "running", completedAt: null })),
      items: thread.items.map((item) =>
        item.type === "user_message"
          ? {
              ...item,
              attachments: [
                {
                  type: "file",
                  id: "rehearsal-notes",
                  name: "rehearsal.txt",
                  mimeType: "text/plain",
                  sizeBytes: 12,
                },
              ],
            }
          : item,
      ),
    }),
  });
  await using _app = app;
  using _environment = environment;
  const original = thread.items.find((item) => item.type === "user_message")!;
  if (original.type !== "user_message") throw new Error("Expected the fixture prompt");
  await saveSentEdit(original.text.replace("Friday", "Monday"));
  await expect.element(page.getByText("Edit pending", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Keep this answer.", { exact: true })).toBeVisible();
  await expect
    .poll(() => document.querySelector("[data-user-message-bubble]")?.textContent)
    .toContain("Move Monday to noon.");
  await expect.poll(() => sentMessages().length).toBe(1);
  const command = sentMessages()[0]!;
  expect(command.requireImmediateDelivery).toBe(true);
  expect(command.attachments).toEqual([]);
  expect(command.dispatchMode).toEqual({ type: "steer_active", targetRunId: thread.runs[0]!.id });
  expect(command.text).toContain('Replace: "Friday"\nWith: "Monday"');
  expect(command.text).toContain("Call Sam first.");
  expect(command.text).toContain("Leave a note.");
  expect(command.text).not.toContain("Keep the recording private.");
  const correction = {
    ...original,
    id: TurnItemId.make("sent-in-place-transport"),
    messageId: command.messageId,
    ordinal: original.ordinal + 2,
    inputIntent: "steer" as const,
    text: command.text,
  };
  await emitThreadEvent(thread.id, {
    type: "turn-item.updated",
    payload: { ...correction, status: "pending", completedAt: null },
  });
  await expect.element(page.getByText("Edit pending", { exact: true })).toBeVisible();
  await emitThreadEvent(thread.id, {
    type: "turn-item.updated",
    payload: { ...correction, status: "completed" },
  });
  await expect.element(page.getByText("Edit delivered", { exact: true })).toBeVisible();
  expect(document.querySelectorAll("[data-user-message-bubble]")).toHaveLength(1);
  await expect.element(sentEditButton("Send now")).not.toBeInTheDocument();
  await expect.element(page.getByText("rehearsal.txt", { exact: true })).toBeVisible();
  await saveSentEdit(original.text.replace("Friday", "Tuesday"));
  await expect.poll(() => sentMessages().length).toBe(2);
  expect(sentMessages()[1]!.text).toContain('Replace: "Monday"\nWith: "Tuesday"');
  expect(sentMessages()[1]!.attachments).toEqual([]);
  expect(document.querySelectorAll("[data-user-message-bubble]")).toHaveLength(1);
});

it("keeps an idle sent edit pending until its provider turn begins", async () => {
  const { app, environment, thread } = await openIdleThread("sent-edit-idle");
  await using _app = app;
  using _environment = environment;
  await saveSentEdit("Move the rehearsal to Monday afternoon.");
  await expect.poll(() => sentMessages().length).toBe(1);
  const correction = sentMessages()[0]!;
  expect(correction.requireImmediateDelivery).toBe(true);
  expect(correction.deliveryIntent).toBe("auto");
  expect(correction.dispatchMode).toEqual({ type: "start_immediately" });

  const earlierRun = thread.runs[0]!;
  const run = {
    ...earlierRun,
    id: RunId.make("sent-edit-idle-run"),
    userMessageId: correction.messageId,
    providerThreadId: ProviderThreadId.make("sent-edit-idle-thread"),
    rootNodeId: NodeId.make("sent-edit-idle-root"),
    activeAttemptId: RunAttemptId.make("sent-edit-idle-attempt"),
    ordinal: earlierRun.ordinal + 1,
    completedAt: null,
  };
  await emitThreadEvent(thread.id, {
    type: "run.created",
    payload: { ...run, status: "starting", startedAt: null },
  });
  await expect.element(page.getByText("Edit pending", { exact: true })).toBeVisible();
  await emitThreadEvent(thread.id, {
    type: "provider-turn.updated",
    payload: {
      id: ProviderTurnId.make("sent-edit-idle-turn"),
      providerThreadId: run.providerThreadId,
      nodeId: run.rootNodeId,
      runAttemptId: run.activeAttemptId,
      nativeTurnRef: null,
      status: "running",
      ordinal: 1,
      startedAt: run.requestedAt,
      completedAt: null,
    },
  });
  await expect.element(page.getByText("Edit delivered", { exact: true })).toBeVisible();
  expect(document.querySelectorAll("[data-user-message-bubble]")).toHaveLength(1);
});

it("keeps a rejected edit and retries it from the original bubble", async () => {
  const { app, environment, thread, router, other } = await openIdleThread(
    "sent-retry",
    undefined,
    {
      holdCommand: (command) => command.type === "message.dispatch",
    },
  );
  await using _app = app;
  using _environment = environment;
  await saveSentEdit("Move the rehearsal to Thursday afternoon.");
  await expect.poll(() => sentMessages().length).toBe(1);
  await rejectPendingCommand("The edit could not be sent immediately.");
  await expect.element(sentEditButton("Retry edit")).toBeVisible();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: other.id },
  });
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });
  await expect
    .element(page.getByText("Move the rehearsal to Thursday afternoon.", { exact: true }))
    .toBeVisible();
  await sentEditButton("Retry edit").click();
  await expect.poll(() => sentMessages().length).toBe(2);
  expect(sentMessages()[1]!.text).toBe(sentMessages()[0]!.text);
  expect(sentMessages()[1]!.commandId).not.toBe(sentMessages()[0]!.commandId);
  expect(sentMessages()[1]!.requireImmediateDelivery).toBe(true);
  await expect.element(page.getByText("Edit pending", { exact: true })).toBeVisible();
});

it.each(["turn item", "conversation message"] as const)(
  "folds a uniquely matched legacy correction from a %s into its original bubble",
  async (representation) => {
    const { app, environment } = await openIdleThread(
      `sent-legacy-${representation}`,
      "Keep this answer.",
      {
        update: (thread) => {
          const original = thread.items.find((item) => item.type === "user_message")!;
          const run = thread.runs[0]!;
          const correctionId = MessageId.make("sent-legacy-correction");
          const queued = {
            ...run,
            id: RunId.make("sent-legacy-run"),
            userMessageId: correctionId,
            ordinal: run.ordinal + 1,
            status: "queued" as const,
            startedAt: null,
            completedAt: null,
          };
          const text = "> " + original.text + "\n\nCorrection to my earlier message:\nTry Monday.";
          if (representation === "conversation message") {
            return {
              ...thread,
              runs: [...thread.runs, queued],
              messages: [
                {
                  id: correctionId,
                  threadId: thread.id,
                  runId: queued.id,
                  nodeId: null,
                  role: "user",
                  text,
                  attachments: [],
                  streaming: false,
                  createdBy: "user",
                  creationSource: "web",
                  createdAt: original.updatedAt,
                  updatedAt: original.updatedAt,
                },
              ],
            };
          }
          return {
            ...thread,
            runs: [...thread.runs, queued],
            items: [
              ...thread.items,
              {
                ...original,
                id: TurnItemId.make(correctionId),
                runId: queued.id,
                messageId: correctionId,
                ordinal: original.ordinal + 2,
                inputIntent: "queued_turn",
                status: "pending",
                text,
              },
            ],
          };
        },
      },
    );
    await using _app = app;
    using _environment = environment;
    await expect.element(page.getByText("Try Monday.", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Earlier edit queued", { exact: true })).toBeVisible();
    await expect.element(sentEditButton("Send now")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-user-message-bubble]")).toHaveLength(1);
    expect(sentMessages()).toHaveLength(0);
  },
);

it("comments on a completed reply without sending the existing draft", async () => {
  const { app, environment } = await openIdleThread("sent-reply", "Keep this answer.");
  await using _app = app;
  using _environment = environment;
  await editor.click();
  await userEvent.keyboard("Keep my draft");
  await page.getByRole("button", { name: "Comment on reply", exact: true }).click();
  await page.getByTestId("sent-message-editor").click();
  await userEvent.keyboard("Why Friday?");
  await page.getByRole("button", { name: "Send comment", exact: true }).click();
  await expect.poll(() => sentMessages()[0]?.text).toBe("> Keep this answer.\n\nWhy Friday?");
  await expect.element(editor).toHaveTextContent("Keep my draft");
});

it("leaves completions to Cotypist while correcting emphasis", async () => {
  const complete = vi.fn(async () => "unwanted");
  vi.stubGlobal("slubSentence", { complete });
  try {
    const { app, environment } = await openIdleThread("no-completions");
    await using _app = app;
    using _environment = environment;
    await editor.click();
    await userEvent.keyboard("Can you take a look");
    expect(prediction()).toBeNull();
    await userEvent.keyboard(" for ME ");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sentMessages()[0]?.text).toBe("Can you take a look for *me*");
    expect(complete).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("allows a handoff to finish while still flagging slow ordinary requests", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let slow: string[] = [];
  const stop = subscribeSlowRpcAckRequests((requests) => {
    slow = requests.map((r) => r.requestId);
  });
  try {
    trackRpcRequestSent("brief", "server.slubNewThread");
    trackRpcRequestSent("other", "server.other");
    await vi.advanceTimersByTimeAsync(15_001);
    expect(slow).toEqual(["other"]);
    acknowledgeRpcRequest("other");
    await vi.advanceTimersByTimeAsync(165_000);
    expect(slow).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(slow).toEqual(["brief"]);
  } finally {
    stop();
    acknowledgeRpcRequest("brief");
    acknowledgeRpcRequest("other");
    vi.useRealTimers();
  }
});

it.each(["starting", "streaming", "ready", "ended without a brief"])(
  "shows one handoff line while %s",
  async (phase) => {
    const ready = phase === "ready";
    const ended = phase === "ended without a brief";
    const id = MessageId.make("slub-new:sample:command");
    const { app, environment } = await openIdleThread(
      "handoff-row-" + phase,
      "Private brief body",
      {
        original: newThreadBriefPrompt("Let's use Comet!", []),
        update: (thread) => ({
          ...thread,
          runs: thread.runs.map((run) => ({
            ...run,
            userMessageId: id,
            ...(ready || ended ? {} : { status: "running" as const, completedAt: null }),
          })),
          items: thread.items
            .filter((item) => (!ended && phase !== "starting") || item.type !== "assistant_message")
            .map((item) =>
              item.type === "user_message"
                ? { ...item, messageId: id }
                : item.type === "assistant_message" && !ready
                  ? { ...item, streaming: true, status: "running" as const, completedAt: null }
                  : item,
            ),
        }),
      },
    );
    await using _app = app;
    using _env = environment;
    const label = ready
      ? "View handoff"
      : ended
        ? "Fresh session requested"
        : "Preparing a fresh session…";
    await expect.element(page.getByText(label, { exact: true })).toBeVisible();
    expect(document.body.innerText.split(label)).toHaveLength(2);
    expect(document.body.innerText).not.toContain("Working");
    expect(document.body.innerText).not.toContain("Private brief body");
    if (!ready) expect(document.body.innerText).toContain("Let's use Comet!");
    if (ready) {
      await page.getByText(label).click();
      await expect.element(page.getByText("Private brief body")).toBeVisible();
    }
  },
);

it("keeps a linked thread for the next message when /new prepares a handoff", async () => {
  const { app, environment, other } = await openIdleThread("linked-handoff");
  await using _app = app;
  using _environment = environment;
  const ref = {
    environmentId: ENVIRONMENT_ID,
    threadId: threadWithHistory("linked-handoff", 1).id,
  };
  const record = threadContextRecord({ ...ref, threadId: other.id }, "Design");
  const link = formatInlineContextReference(threadContextReference(record));
  const store = useComposerDraftStore.getState();
  store.setThreadContexts(ref, [record]);
  store.setPrompt(ref, "/new See " + link);
  await expect.poll(() => editor.element().textContent).toContain("/new See");
  vi.mocked(requestNewThread).mockResolvedValueOnce({
    threadId: ref.threadId,
    parentThreadId: ref.threadId,
    title: "New",
    path: "agent",
    reason: null,
  });
  await userEvent.click(
    editor.element().closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!,
  );
  await expect.poll(() => vi.mocked(requestNewThread).mock.calls.length).toBe(1);
  const draft = () => useComposerDraftStore.getState().getComposerDraft(ref);
  await expect.poll(() => draft()?.prompt).toBe("See " + link);
  expect(draft()?.threadContexts).toEqual([record]);
  expect(sentMessages()).toHaveLength(0);
});

it.each(["failure", "editing", "failure while editing", "success"])(
  "preserves /new drafts during a handoff on %s",
  async (scenario) => {
    const name = "handoff-" + scenario;
    const { app, environment } = await openIdleThread(name);
    await using _app = app;
    using _environment = environment;
    const ref = { environmentId: ENVIRONMENT_ID, threadId: threadWithHistory(name, 1).id };
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof requestNewThread>>>();
    const request = vi.mocked(requestNewThread).mockClear().mockReturnValueOnce(pending.promise);
    await editor.click();
    await userEvent.keyboard("/new focus");
    await userEvent.click(
      editor.element().closest("form")!.querySelector<HTMLButtonElement>('button[type="submit"]')!,
    );
    await expect.poll(() => request.mock.calls.length).toBe(1);
    await expect.poll(() => editor.element().textContent).toBe("");
    const changed = scenario.includes("editing");
    const store = useComposerDraftStore.getState();
    if (changed) store.setPrompt(ref, "Another thought");
    pending.resolve(
      !scenario.startsWith("failure")
        ? {
            threadId: ref.threadId,
            parentThreadId: ref.threadId,
            title: "New",
            path: "agent",
            reason: null,
          }
        : null,
    );
    await pending.promise;
    await expect
      .poll(() => editor.element().textContent)
      .toBe(changed ? "Another thought" : scenario === "success" ? "" : "/new focus");
    expect(sentMessages()).toHaveLength(0);
  },
);

it("groups consecutive directly typed emphasized words into one bold span with prose casing", async () => {
  const { app, environment } = await openIdleThread("bold-emphasis-runs");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard(
    "REALLY GOOD. I FUCKING HATE YOU! I GOT it, and I REALLY LOVE OPUS. WHAT A GREAT DAY?! Is it REALLY GOOD? REALLY GOOD? AN EXAMPLE in `REALLY GOOD` and REALLY API GOOD.{Enter}",
  );
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe(
      "**Really good**. I **fucking hate you!** I *got* it, and I **really love Opus**. **What a great day?!** Is it **really good**? **Really good?** *An example* in `REALLY GOOD` and *really* API *good*.",
    );
});

it("handles Backspace, Undo, typo fixes, dot-revert, manual formatting and paste around grouped bold", async () => {
  const { app, environment } = await openIdleThread("bold-emphasis-guards");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  const draft = () => serializeEditorDoc(tiptap.state.doc).value;

  // Immediate Backspace after 2nd word restores previous italic + unformatted latest word.
  await userEvent.keyboard("I FUCKING HATE ");
  expect(draft()).toBe("I **fucking hate** ");
  await userEvent.keyboard("{Backspace}");
  expect(draft()).toBe("I *fucking* HATE");
  await userEvent.keyboard(" ");
  expect(draft()).toBe("I *fucking* HATE ");

  // Backspace typo fix inside 2nd word still merges; compounded punctuation + Backspace restores 2-word bold + latest word.
  await userEvent.keyboard("REALLY GOOX{Backspace}D NOW?!{Backspace}");
  expect(draft()).toBe("I *fucking* HATE **really good** NOW");
  await userEvent.keyboard(" ");

  // Undo reverts only the bold promotion step.
  await userEvent.keyboard("VERY NICE ");
  expect(draft()).toBe("I *fucking* HATE **really good** NOW **very nice** ");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(draft()).toBe("I *fucking* HATE **really good** NOW *very* NICE");
  await userEvent.keyboard(" ");

  // Dot-revert after a consecutive word restores the prior emphasis span and keeps the filename literal.
  await userEvent.keyboard("REALLY WORD.txt ");
  expect(draft()).toBe("I *fucking* HATE **really good** NOW *very* NICE *really* WORD.txt ");

  // Arrow movement breaks an emphasis run.
  await userEvent.keyboard("REALLY {ArrowLeft}{ArrowRight}GOOD ");
  expect(draft()).toBe(
    "I *fucking* HATE **really good** NOW *very* NICE *really* WORD.txt *really* *good* ",
  );

  // Manual italic and manual bold are never absorbed into a bold run.
  await userEvent.keyboard("*manual* GOOD **bolded** GOOD ");
  expect(draft()).toBe(
    "I *fucking* HATE **really good** NOW *very* NICE *really* WORD.txt *really* *good* *manual* *good* **bolded** *good* ",
  );

  // Pasted capitals are never absorbed into a bold run.
  const data = new DataTransfer();
  data.setData("text/plain", "REALLY ");
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await userEvent.keyboard("GOOD{Enter}");
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe(
      "I *fucking* HATE **really good** NOW *very* NICE *really* WORD.txt *really* *good* *manual* *good* **bolded** *good* REALLY *good*",
    );
});

it("emphasizes I GOT after selection replacement, before a hard break, and at submit while keeping quotes literal", async () => {
  const { app, environment } = await openIdleThread("got-editing-regression");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  const tiptap = (editor.element() as HTMLElement & { editor: Editor }).editor;
  const draft = () => serializeEditorDoc(tiptap.state.doc).value;

  // Replacing a selected word directly with GOT emphasizes it at submit/punctuation.
  await userEvent.keyboard("I had it.");
  tiptap.commands.setTextSelection({ from: 3, to: 6 });
  await userEvent.keyboard("GOT,");
  expect(draft()).toBe("I *got*, it.");

  // Typing GOT directly before a hard break finishes cleanly.
  await userEvent.keyboard("{End}{Shift>}{Enter}{/Shift}next");
  const breakPos =
    tiptap.state.doc.textBetween(1, tiptap.state.doc.content.size, "\n").indexOf("\n") + 1;
  tiptap.commands.setTextSelection(breakPos);
  await userEvent.keyboard(" I GOT ");
  expect(draft()).toBe("I *got*, it. I *got* \nnext");

  // Unquoted trailing I GOT finishes on submit; quoted capitals stay literal.
  tiptap.commands.setTextSelection(tiptap.state.doc.content.size - 1);
  await userEvent.keyboard(' "I GOT" and I GOT{Enter}');
  await expect
    .poll(() => sentMessages()[0]?.text)
    .toBe('I *got*, it. I *got* \nnext "I GOT" and I *got*');
});
