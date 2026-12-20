import { createMemoryHistory } from "@tanstack/react-router";
import { ASSISTANT_CITATION_MAX_COMMENT_LENGTH } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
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

// Inert fixture: the socket is the only fake layer and nothing reaches a real agent.
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

beforeEach(() => appAtomRegistry.reset());

const insertText = (text: string) => cdp().send("Input.insertText", { text });
const sends = () => dispatchedCommands().filter((command) => command.type === "message.dispatch");
const SHOTS = "../../slub/tmp/shared-text-area";

async function openThread(name: string) {
  const thread = threadWithHistory(name, 2);
  const environment = installFakeEnvironment([thread], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1050, 800);
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 1 for ${name}.`, { exact: true })).toBeVisible();
  return {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
    },
  };
}

/** Screenshots in light, then dark through the system appearance the app follows. */
async function shootBothThemes(name: string) {
  for (const theme of ["light", "dark"] as const) {
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    });
    await vi.waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(theme === "dark"),
    );
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
  }
  await cdp().send("Emulation.setEmulatedMedia", { features: [] });
}

const paragraphEditor = () =>
  document.querySelector<HTMLElement>('[data-testid="paragraph-comment-editor"]');
const markers = () =>
  [...document.querySelectorAll("[data-paragraph-reaction]")].map((node) => node.textContent);

async function expectMessageFocus() {
  const message = page.getByTestId("composer-editor");
  await expect.element(message).toHaveFocus();
  await userEvent.keyboard("Next thought");
  expect(message.element().textContent).toContain("Next thought");
  expect(sends()).toHaveLength(0);
}

it.each(["paragraph", "selection"])("Enter returns focus after a %s comment", async (kind) => {
  const name = `comment-focus-${kind}`;
  await using _app = await openThread(name);
  const paragraph = page.getByText(`Answer 1 for ${name}.`, { exact: true });
  await userEvent.hover(paragraph);
  if (kind === "selection") await userEvent.tripleClick(paragraph);
  const label = kind === "selection" ? "Comment on selection" : "Comment on this paragraph";
  await userEvent.click(page.getByRole("button", { name: label }));
  const field = page.getByTestId(`${kind === "selection" ? "citation" : kind}-comment-editor`);
  await expect.element(field).toHaveFocus();
  await insertText("x".repeat(ASSISTANT_CITATION_MAX_COMMENT_LENGTH + 1));
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toHaveFocus();
  expect(field.element().textContent).toHaveLength(ASSISTANT_CITATION_MAX_COMMENT_LENGTH + 1);
  await userEvent.keyboard("{Meta>}a{/Meta}");
  await insertText("First");
  field
    .element()
    .dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
    );
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}Second");
  expect((field.element() as HTMLElement).innerText).toMatch(/First\n+Second/);
  await userEvent.keyboard("{Enter}");
  await expect.element(field).not.toBeInTheDocument();
  await expectMessageFocus();
});

it("keeps an empty paragraph comment open and respects the next click on blur", async () => {
  await using _app = await openThread("paragraph-blur");
  await userEvent.hover(page.getByText("Answer 1 for paragraph-blur.", { exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByTestId("paragraph-comment-editor")).toHaveFocus();
  await insertText("Keep on blur");
  const other = document.body.appendChild(document.createElement("input"));
  try {
    other.focus();
    await expect.poll(markers).toEqual([expect.stringContaining("Keep on blur")]);
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(other);
    expect(sends()).toHaveLength(0);
  } finally {
    other.remove();
  }
});

it("opens the paragraph comment in the shared comment editor, with the composer's shortcuts", async () => {
  await using _app = await openThread("shared-paragraph");
  const paragraph = page.getByText("Answer 1 for shared-paragraph.", { exact: true });
  await userEvent.hover(paragraph);
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  const editor = page.getByRole("textbox", { name: "Comment on this paragraph" });
  await expect.element(editor).toHaveFocus();
  // Same frame and buttons as a selection comment.
  const frame = paragraphEditor()!.closest("[data-paragraph-comment-editor]")!;
  expect(frame.querySelector('[data-slub-text-area="comment"]')).not.toBeNull();
  await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();

  // Smart symbols, Backspace-to-revert, Shift+Enter for a new line, and an all-caps word.
  await userEvent.keyboard("A ->");
  expect(paragraphEditor()!.textContent).toBe("A →");
  // Backspace right after the change brings back what was typed; the next one is ordinary.
  await userEvent.keyboard("{Backspace}");
  expect(paragraphEditor()!.textContent).toBe("A ->");
  await userEvent.keyboard(" B{Shift>}{Enter}{/Shift}see `x -> y` and https://a.test/b->c");
  expect(paragraphEditor()!.innerText).toContain("`x -> y`");
  expect(paragraphEditor()!.innerText).toContain("https://a.test/b->c");
  await shootBothThemes("paragraph-comment");

  // Escape cancels without saving.
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(paragraphEditor()).toBeNull());
  expect(markers()).toEqual([]);

  // Enter saves the comment beside its paragraph; nothing is sent.
  await userEvent.hover(paragraph);
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  await insertText("Keep this");
  await userEvent.keyboard("{Enter}");
  await expect.poll(markers).toEqual([expect.stringContaining("Keep this")]);
  expect(sends()).toHaveLength(0);
});

it("⌘Enter in a paragraph comment saves it and sends the reply exactly once", async () => {
  await using _app = await openThread("shared-send");
  await userEvent.hover(page.getByText("Answer 1 for shared-send.", { exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  await insertText("Send this now");
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  // The send goes through the composer (spelling settles first), so allow it a moment.
  await vi.waitFor(() => expect(sends()).toHaveLength(1), { timeout: 8_000 });
  expect(sends()[0]).toMatchObject({ text: expect.stringContaining("Send this now") });
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(sends()).toHaveLength(1);
  expect(markers()).toEqual([]);
});

it("shows one Comment for selected text, and the selection comment uses the same editor", async () => {
  await using _app = await openThread("shared-selection");
  const paragraph = page.getByText("Answer 1 for shared-selection.", { exact: true });
  await userEvent.hover(paragraph);
  await expect
    .element(page.getByRole("toolbar", { name: "React to this paragraph" }))
    .toBeVisible();
  await userEvent.tripleClick(paragraph);
  const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
  await expect.element(toolbar).toBeVisible();
  await expect
    .element(page.getByRole("toolbar", { name: "React to this paragraph" }))
    .not.toBeInTheDocument();
  expect(
    [...document.querySelectorAll("button")].filter((button) => button.textContent === "Comment"),
  ).toHaveLength(1);
  // Same opaque look as the paragraph toolbar; no glass.
  const toolbarElement = toolbar.element() as HTMLElement;
  expect(toolbarElement.className).not.toContain("surface-glass");
  expect(toolbarElement.className).toContain("bg-popover");
  await shootBothThemes("selection-toolbar");

  await userEvent.click(page.getByRole("button", { name: "Comment on selection" }));
  const editor = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(editor).toHaveFocus();
  const field = editor.element().closest('[data-slub-text-area="comment"]');
  expect(field).not.toBeNull();
  await userEvent.keyboard("so => fine");
  // The composer's sentence capitals apply here too.
  expect(editor.element().textContent).toBe("So ⇒ fine");
  // Undo brings back what was typed.
  await userEvent.keyboard("{Meta>}z{/Meta}");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  await userEvent.keyboard("{Meta>}z{/Meta}");
  expect(editor.element().textContent).not.toContain("⇒");
  await shootBothThemes("selection-comment");
  expect(sends().map((send) => (send as { text?: string }).text)).toEqual([]);
});

it("/ offers local commands in a comment, and # stays plain text", async () => {
  await using _app = await openThread("shared-slash");
  await userEvent.hover(page.getByText("Answer 1 for shared-slash.", { exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Comment on this paragraph" }));
  await userEvent.keyboard("On /");
  await expect.element(page.getByRole("option", { name: /\/date/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /\/plain/ })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/comment-slash-menu.png` });
  await userEvent.keyboard("dat{Enter}");
  await vi.waitFor(() => expect(paragraphEditor()!.textContent).toMatch(/^On \d{4}-\d{2}-\d{2}$/u));
  // /plain turns the symbols off and says so; /prose (or the note) turns them back on.
  await userEvent.keyboard(" /plain{Enter}");
  await expect.element(page.getByText("Plain text · /prose to undo")).toBeVisible();
  await userEvent.keyboard("a -> b");
  expect(paragraphEditor()!.textContent).toContain("a -> b");
  // The note keeps focus in the field.
  await userEvent.click(page.getByText("Plain text · /prose to undo"));
  await userEvent.keyboard(" #notes");
  expect(paragraphEditor()!.textContent).toContain("#notes");
  expect(
    paragraphEditor()!.querySelector("[data-project-tag], [data-project-tag-chip]"),
  ).toBeNull();
  expect(sends()).toHaveLength(0);
});
