import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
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

beforeEach(() => {
  appAtomRegistry.reset();
  setTypingHoldTimingsForTests({ graceMs: 400, typingIdleMs: 1_200, maxMs: 20_000 });
});
afterEach(() => setTypingHoldTimingsForTests());

async function openIdleThread(name: string) {
  const thread = threadWithHistory(name, 1);
  const other = threadWithHistory(name + "-other", 1);
  const environment = installFakeEnvironment(
    [
      {
        ...thread,
        items: thread.items.map((item) =>
          item.type === "user_message"
            ? { ...item, text: "Move the rehearsal to Friday afternoon." }
            : item,
        ),
      },
      other,
    ],
    { acceptCommands: true },
  );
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
  return { app, environment, router, other };
}

const sentMessages = () =>
  dispatchedCommands().flatMap((command) => (command.type === "message.dispatch" ? [command] : []));

const editor = page.getByTestId("composer-editor");
const prediction = () => editor.element().querySelector<HTMLElement>("[data-slub-prediction]");

it("keeps the preview out of the document and the dispatched message", async () => {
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
      "For *words* it is *that* easy. A word *or a sentence* *fragment* in UI UX HUD API NASA AI US HDMI. Ask *Matt* if *Opus* can *try*",
    );
});

it("keeps pasted capitals literal and restores the original typed phrase on Backspace", async () => {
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

it("returns a single question mark to the sentence after Backspace", async () => {
  const { app, environment } = await openIdleThread("emphatic-backspace");
  await using _app = app;
  using _environment = environment;
  await userEvent.click(editor);
  await userEvent.keyboard("Did you mean TODAY?!{Backspace} NOW!{Backspace}{Enter}");
  await expect.poll(() => sentMessages()[0]?.text).toBe("Did you mean *today*? NOW");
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
