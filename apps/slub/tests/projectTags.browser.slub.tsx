import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  WS_METHODS,
  type OrchestrationMessageContext,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import { useComposerDraftStore, type DraftId } from "../../web/src/composerDraftStore";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { setAppearanceMode, setTheme } from "../../web/src/hooks/useTheme";
import appCss from "../../web/src/index.css?inline";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { readCarriedContext, resetCarriedContextForTests } from "../carriedContext";
import { projectTagTokens, stripProjectTags, withContext } from "../projectTags";
import { DEFAULT_TYPING_HOLD_TIMINGS } from "../typingHold";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

async function openComposer(name: string, messages = 1) {
  const thread = threadWithHistory(`project-tags-${name}`, messages);
  const environment = installFakeEnvironment(
    name === "share" ? [thread, threadWithHistory("Autocorrect", 1)] : [thread],
    {
      acceptCommands: true,
      extraProjects: [
        { id: ProjectId.make("project-music"), title: "Music Connect" },
        { id: ProjectId.make("project-notes"), title: "Notes" },
        { id: ProjectId.make("project-slub"), title: "Slub Code" },
      ],
    },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer ${messages - 1} for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  return { editor, app, environment, thread, router };
}

/** A draft with one line for this thread, a two-line Music Connect block, and a closing line. */
async function openTaggedDraft(name: string) {
  resetCarriedContextForTests();
  localStorage.removeItem("slub.carriedContext.v1");
  const opened = await openComposer(name);
  await userEvent.keyboard("Hello there{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard(
    "{Enter}Fix audio{Shift>}{Enter}{/Shift}And levels.{Shift>}{Enter}{Enter}{/Shift}Bye",
  );
  await expect.poll(() => chips(opened.editor).length).toBe(1);
  const source = scopeThreadRef(ENVIRONMENT_ID, opened.thread.id);
  const sourcePrompt = () => useComposerDraftStore.getState().getComposerDraft(source)?.prompt;
  const draftId = () => /^\/draft\/(.+)$/.exec(opened.router.state.location.pathname)?.[1] ?? "";
  const chooseChipAction = async (action: string) => {
    await userEvent.click(
      opened.editor.getByRole("button", { name: "Project tag: Music Connect" }),
    );
    await userEvent.click(page.getByRole("menuitem", { name: action }));
  };
  return { ...opened, source, sourcePrompt, draftId, chooseChipAction };
}

/** A new draft's first send waits for its project's t3.json, which the fake server never has. */
const answerProjectFile = () =>
  answerRpc(WS_METHODS.projectsReadFile, (input: { relativePath: string }) =>
    Effect.succeed({
      relativePath: input.relativePath,
      contents: "",
      byteLength: 0,
      truncated: false,
    }),
  );

const chips = (editor: { element: () => Element }) =>
  editor.element().querySelectorAll("[data-project-tag-chip]");

it("opens the project menu only for # plus a letter, and Escape closes it", async () => {
  const { editor, app, environment } = await openComposer("menu");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 # Heading");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  await userEvent.keyboard(" #mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("listbox", { name: "Projects" })).not.toBeInTheDocument();
  expect(chips(editor)).toHaveLength(0);
});

it("keeps the picker open across a project-name space and only replaces the query", async () => {
  const { editor, app, environment, thread } = await openComposer("multiword");
  using _environment = environment;
  await using _app = app;
  const projects = page.getByRole("listbox", { name: "Projects" });
  const slub = projects.getByRole("option", { name: "Slub Code" });
  await userEvent.keyboard("Keep this #Slub ");
  await expect.element(slub).toBeVisible();
  await userEvent.keyboard("Code to discuss");
  await expect.element(projects).not.toBeInTheDocument();
  expect(chips(editor)).toHaveLength(0);
  await userEvent.keyboard("{End}" + "{ArrowLeft}".repeat(" to discuss".length));
  await expect.element(slub).toBeVisible();
  await userEvent.keyboard("{Tab}");
  const source = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const prompt = useComposerDraftStore.getState().getComposerDraft(source)!.prompt;
  expect(projectTagTokens(prompt).map(({ tag }) => tag.projectId)).toEqual(["project-slub"]);
  expect(stripProjectTags(prompt)).toBe("Keep this  to discuss");
  expect(window.getSelection()?.anchorNode?.textContent).toContain(" to discuss");
});

it("leaves Markdown headings and inline code out of the project picker", async () => {
  const { editor, app, environment } = await openComposer("markdown-query");
  using _environment = environment;
  await using _app = app;
  const projects = page.getByRole("listbox", { name: "Projects" });
  await userEvent.keyboard("## Slub Code{Shift>}{Enter}{/Shift}a `use #Slub Code");
  await expect.element(projects).not.toBeInTheDocument();
  await userEvent.keyboard("` here");
  await userEvent.keyboard("{ArrowLeft}".repeat(" here`".length));
  await expect.element(projects).not.toBeInTheDocument();
  expect(chips(editor)).toHaveLength(0);
});

it("grows while writing and compacts for a wheel gesture over scrollable history", async () => {
  await page.viewport(1280, 900);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(1280, 900) };
  const styles = document.createElement("style");
  styles.textContent = appCss;
  document.head.append(styles);
  using _styles = { [Symbol.dispose]: () => styles.remove() };
  const { editor, app, environment, thread, router } = await openComposer("reading-height", 26);
  using _environment = environment;
  await using _app = app;
  const viewport = document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
  const edit = editor.element() as HTMLElement;
  const stack = edit.closest<HTMLElement>("[data-slub-composer-height]")!;
  const mode = () => stack.dataset.slubComposerHeight;
  const source = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const prompt = () => useComposerDraftStore.getState().getComposerDraft(source)?.prompt;
  const height = () => edit.getBoundingClientRect().height;
  const wheel = (target: Element, deltaY: number) =>
    target.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
  const longDraft = Array.from({ length: 13 }, (_, index) => `Draft line ${index + 1}.`).join("\n");
  await userEvent.keyboard(longDraft.replaceAll("\n", "{Shift>}{Enter}{/Shift}"));
  const draft = prompt();
  const expanded = height();
  expect(expanded).toBeGreaterThan(210);

  await userEvent.hover(viewport, { position: { x: 30, y: 30 } });
  expect(viewport.scrollHeight, getComputedStyle(viewport).overflowY).toBeGreaterThan(
    viewport.clientHeight,
  );
  viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
  expect(viewport.scrollTop, getComputedStyle(viewport).overflowY).toBeGreaterThan(0);
  expect(mode()).toBe("writing");
  wheel(edit, -100);
  expect(mode()).toBe("writing");
  wheel(viewport, -100);
  await expect.poll(mode).toBe("reading");
  const lineHeight = parseFloat(getComputedStyle(edit).lineHeight);
  expect(height()).toBeCloseTo(5 * lineHeight + 8, 0);
  expect(prompt()).toBe(draft);
  expect(document.activeElement).toBe(edit);

  await userEvent.hover(editor, { position: { x: 30, y: 20 } });
  await expect.poll(mode).toBe("writing");
  expect(height()).toBe(expanded);
  await userEvent.hover(viewport, { position: { x: 30, y: 30 } });
  wheel(viewport, 100);
  await expect.poll(mode).toBe("reading");
  await userEvent.keyboard(" Done.");
  await expect.poll(mode).toBe("writing");
  expect(prompt()).toBe(draft + " Done.");
  const selection = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  expect(selection.bottom).toBeLessThanOrEqual(edit.getBoundingClientRect().bottom + 1);

  await page.viewport(520, 340);
  expect(stack.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(stack.getBoundingClientRect().bottom).toBeLessThanOrEqual(340);
  expect(edit.scrollWidth).toBe(edit.clientWidth);

  const draftId = "composer-height-new-draft" as DraftId;
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(
      scopeProjectRef(ENVIRONMENT_ID, ProjectId.make("project-slub")),
      draftId,
      { envMode: "local" },
    );
  await page.viewport(1280, 900);
  await router.navigate({ to: "/draft/$draftId", params: { draftId } });
  await userEvent.click(editor);
  await userEvent.keyboard(longDraft.replaceAll("\n", "{Shift>}{Enter}{/Shift}"));
  const newEdit = editor.element() as HTMLElement;
  expect(
    newEdit.closest("[data-slub-composer-height]")?.getAttribute("data-slub-composer-height"),
  ).toBe("writing");
  expect(newEdit.getBoundingClientRect().height).toBeGreaterThan(210);
  expect(
    newEdit.closest("[data-chat-composer-stack]")!.getBoundingClientRect().top,
  ).toBeGreaterThan(0);
});

it.each(["Enter", "Tab"])(
  "%s accepts a destination and Shift+Enter continues the block",
  async (key) => {
    const { editor, app, environment } = await openComposer(`chip-${key}`);
    using _environment = environment;
    await using _app = app;
    await userEvent.keyboard("#mc");
    await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
    await userEvent.keyboard(`{${key}}fix audio{Shift>}{Enter}{/Shift}and levels`);
    await expect.poll(() => chips(editor).length).toBe(1);
    expect(editor.element().querySelectorAll("[data-project-tag-block]")).toHaveLength(2);
    await userEvent.keyboard("{Shift>}{Enter}{Enter}{/Shift}for me");
    expect(editor.element().textContent).toContain("For me");
    expect(editor.element().querySelectorAll("[data-project-tag-block]")).toHaveLength(2);
  },
);

it("changes an existing destination for its entire tagged block", async () => {
  const { editor, app, environment } = await openComposer("retarget");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Tab}fix audio{Shift>}{Enter}{/Shift}and levels");
  await userEvent.click(editor.getByRole("button", { name: "Project tag: Music Connect" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Change project" }));
  await userEvent.click(page.getByText("Notes", { exact: true }).last());
  await expect.element(editor.getByRole("button", { name: "Project tag: Notes" })).toBeVisible();
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]).toMatchObject({
    projectId: "project-notes",
    initialMessage: { text: "Fix audio\nAnd levels" },
  });
});

it("sends the tagged part to a new thread in its project and marks it in the current thread", async () => {
  const { editor, app, environment } = await openComposer("send");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("hello there{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Enter}fix audio{Shift>}{Enter}{Enter}{/Shift}bye");
  await expect.poll(() => chips(editor).length).toBe(1);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(JSON.stringify(dispatchedCommands())).toContain("[Sent to Music Connect, not for you]");
  expect(launches[0]).toMatchObject({
    projectId: "project-music",
    initialMessage: {
      text: withContext("Fix audio", "Hello there\nBye"),
    },
  });
});

it("moves a tagged block to a new thread as an unsent draft and carries the rest as context", async () => {
  const { editor, app, environment, sourcePrompt, draftId, chooseChipAction } =
    await openTaggedDraft("move");
  using _environment = environment;
  await using _app = app;
  using _projectFile = answerProjectFile();
  const launches: Array<{ projectId: string; initialMessage: { text: string } }> = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  // The hover hint says what a click does before anyone has to try it.
  await userEvent.hover(editor.getByRole("button", { name: "Project tag: Music Connect" }));
  await expect
    .element(page.getByText("Click to open this part in a new thread, or to change the project"))
    .toBeVisible();
  await chooseChipAction("Move to a new thread");

  // The new thread is a draft in the tagged project: nothing was sent.
  await expect.poll(draftId).not.toBe("");
  const draft = useComposerDraftStore.getState();
  expect(draft.getDraftSession(draftId() as never)?.projectId).toBe("project-music");
  await expect.poll(() => editor.element().textContent).toContain("Fix audio");
  expect(chips(editor)).toHaveLength(0);
  expect(launches).toHaveLength(0);
  expect(dispatchedCommands().filter((command) => command.type === "message.dispatch")).toEqual([]);
  // Nothing of the block is left in the original draft.
  expect(sourcePrompt()).toBe("Hello there\nBye");

  // The rest of the message waits out of the way, not in the text being typed.
  await expect.element(page.getByText("Context from your original message")).toBeVisible();
  expect(editor.element().textContent).not.toContain("Hello there");
  await userEvent.click(page.getByRole("button", { name: "Show", exact: true }));
  await expect
    .poll(() => document.querySelector("[data-carried-context-text]")?.textContent)
    .toBe("Hello there\nBye");

  // The caret is at the end of the moved text, so typing carries straight on.
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard(" Now.{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]).toMatchObject({
    projectId: "project-music",
    initialMessage: {
      text: withContext("Fix audio\nAnd levels. Now.", "Hello there\nBye"),
    },
  });
  // The context went with that one send.
  expect(readCarriedContext(draftId())).toBeNull();
});

it("keeps a copy in the original draft, marked as sent instead of routed again", async () => {
  const { editor, app, environment, thread, router, sourcePrompt, draftId, chooseChipAction } =
    await openTaggedDraft("keep");
  using _environment = environment;
  await using _app = app;
  const launches: unknown[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await chooseChipAction("Open in a new thread, keep a copy here");
  await expect.poll(draftId).not.toBe("");
  await expect.poll(() => editor.element().textContent).toContain("Fix audio");
  expect(readCarriedContext(draftId())?.text).toBe("Hello there\nBye");
  // The original keeps every word, and both lines of the block are marked as already opened.
  expect(stripProjectTags(sourcePrompt() ?? "")).toBe("Hello there\nFix audio\nAnd levels.\nBye");
  expect(projectTagTokens(sourcePrompt() ?? "").map((token) => token.tag.opened)).toEqual([
    true,
    true,
  ]);

  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });
  await expect
    .poll(() => editor.element().querySelectorAll("[data-project-tag-opened]").length)
    .toBe(1);
  await userEvent.hover(editor.element().querySelector("[data-project-tag-opened]")!);
  await expect.element(page.getByText(/Already open in its own thread/)).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("{Control>}{End}{/Control}{Enter}");
  await vi.waitFor(
    () => {
      const sent = dispatchedCommands().filter((command) => command.type === "message.dispatch");
      expect(sent.map((command) => command.text)).toEqual([
        "Hello there\n[Sent to Music Connect, not for you]\nFix audio\nAnd levels.\n[/Sent]\nBye",
      ]);
    },
    { timeout: DEFAULT_TYPING_HOLD_TIMINGS.graceMs + 2_000 },
  );
  expect(launches).toHaveLength(0);
});

it("sends the new draft without context once it is removed", async () => {
  const { editor, app, environment, draftId, chooseChipAction } = await openTaggedDraft("remove");
  using _environment = environment;
  await using _app = app;
  using _projectFile = answerProjectFile();
  const launches: Array<{ initialMessage: { text: string } }> = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await chooseChipAction("Move to a new thread");
  await expect.poll(draftId).not.toBe("");
  await userEvent.click(page.getByRole("button", { name: "Remove context" }));
  await expect
    .element(page.getByText("Context from your original message"))
    .not.toBeInTheDocument();
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  expect(launches[0]?.initialMessage.text).toBe("Fix audio\nAnd levels.");
});

it("leaves the draft untouched and says so when the new thread cannot open", async () => {
  const { editor, app, environment, router, sourcePrompt, chooseChipAction } =
    await openTaggedDraft("failure");
  using _environment = environment;
  await using _app = app;
  const before = sourcePrompt();
  const path = router.state.location.pathname;
  const copies = () =>
    Object.values(useComposerDraftStore.getState().draftsByThreadKey).filter(
      (draft) => draft.prompt === "Fix audio\nAnd levels.",
    ).length;
  const copiesBefore = copies();
  using _navigate = vi.spyOn(router, "navigate").mockRejectedValueOnce(new Error("offline"));
  await chooseChipAction("Move to a new thread");
  await expect.element(page.getByText("Could not open a new thread")).toBeVisible();
  await expect.element(page.getByText("Your message is unchanged. Try again.")).toBeVisible();
  expect(sourcePrompt()).toBe(before);
  expect(router.state.location.pathname).toBe(path);
  // No half-made draft is left holding a second copy of the block.
  expect(copies()).toBe(copiesBefore);
  expect(editor.element().textContent).toContain("Fix audio");
  // The chip is pressable again, not stuck on its spinner.
  await expect
    .element(editor.getByRole("button", { name: "Project tag: Music Connect" }))
    .toBeEnabled();
});

it("keeps the chip, its menu and the context banner readable in light and dark", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  const root = document.documentElement;
  using _style = {
    [Symbol.dispose]: () => {
      style.remove();
      setAppearanceMode("light");
    },
  };
  const useMode = async (mode: "light" | "dark") => {
    setAppearanceMode(mode);
    await expect.poll(() => root.classList.contains("dark")).toBe(mode === "dark");
  };
  await page.viewport(1280, 900);
  const { editor, app, environment, thread, router, draftId, chooseChipAction } =
    await openTaggedDraft("themes");
  using _environment = environment;
  await using _app = app;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // Paints every ancestor's background in order, then reads the text colour against the result.
  const contrast = (element: Element) => {
    const lineage: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) lineage.unshift(node);
    context.fillStyle = root.classList.contains("dark") ? "#000" : "#fff";
    context.fillRect(0, 0, 1, 1);
    for (const node of lineage) {
      context.fillStyle = getComputedStyle(node).backgroundColor;
      context.fillRect(0, 0, 1, 1);
    }
    const background = context.getImageData(0, 0, 1, 1).data;
    context.fillStyle = getComputedStyle(element).color;
    context.fillRect(0, 0, 1, 1);
    const text = context.getImageData(0, 0, 1, 1).data;
    const luminance = (pixel: Uint8ClampedArray) =>
      [0.2126, 0.7152, 0.0722].reduce((sum, weight, channel) => {
        const value = pixel[channel]! / 255;
        return sum + weight * (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
      }, 0);
    const [light, dark] = [luminance(background), luminance(text)].sort((a, b) => b - a);
    return (light! + 0.05) / (dark! + 0.05);
  };
  const chip = () => editor.getByRole("button", { name: "Project tag: Music Connect" }).element();
  const chipBackgrounds: string[] = [];
  setTheme("slub");
  for (const mode of ["light", "dark"] as const) {
    await useMode(mode);
    chipBackgrounds.push(getComputedStyle(chip()).backgroundColor);
    expect(contrast(chip()), `${mode} chip`).toBeGreaterThan(4.5);
    await userEvent.click(chip());
    const move = page.getByRole("menuitem", { name: "Move to a new thread" });
    await expect.element(move).toBeVisible();
    expect(contrast(move.element()), `${mode} menu`).toBeGreaterThan(4.5);
    await page.screenshot({ path: `../../slub/tmp/project-chip/chip-menu-${mode}.png` });
    await userEvent.keyboard("{Escape}");
    await expect.element(move).not.toBeInTheDocument();
  }
  expect(chipBackgrounds[0]).not.toBe(chipBackgrounds[1]);
  await useMode("light");
  await chooseChipAction("Open in a new thread, keep a copy here");
  await expect.poll(draftId).not.toBe("");
  const banner = page.getByText("Context from your original message");
  await expect.element(banner).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Show", exact: true }));
  for (const mode of ["light", "dark"] as const) {
    await useMode(mode);
    expect(contrast(banner.element()), `${mode} banner`).toBeGreaterThan(4.5);
    expect(
      contrast(document.querySelector("[data-carried-context-text]")!),
      `${mode} context text`,
    ).toBeGreaterThan(4.5);
    await page.screenshot({ path: `../../slub/tmp/project-chip/context-banner-${mode}.png` });
  }
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
  });
  await expect
    .poll(() => editor.element().querySelectorAll("[data-project-tag-opened]").length)
    .toBe(1);
  for (const mode of ["light", "dark"] as const) {
    await useMode(mode);
    expect(
      contrast(editor.element().querySelector("[data-project-tag-opened]")!),
      `${mode} kept chip`,
    ).toBeGreaterThan(4.5);
    await page.screenshot({ path: `../../slub/tmp/project-chip/kept-chip-${mode}.png` });
  }
});

it("moves a pasted screenshot with its block and leaves none behind", async () => {
  resetCarriedContextForTests();
  const { editor, app, environment, thread, router } = await openComposer("move-screenshot");
  using _environment = environment;
  await using _app = app;
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({
      attachmentId: "pending-moved-screenshot",
      relativeUrl: "/upload",
      expiresAt: 4_102_444_800_000,
    }),
  );
  using _verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/pending-moved-screenshot", expiresAt: 0 }),
  );
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  using _upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  await userEvent.keyboard("Mine.{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Tab}See ");
  const canvas = document.createElement("canvas");
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const data = new DataTransfer();
  data.items.add(new File([png], "screenshot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  const pasted = editor.getByRole("button", { name: /Image attachment, screenshot\.png, / });
  await expect.element(pasted).toBeVisible();
  const source = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const drafts = () => useComposerDraftStore.getState();
  const sourceImage = drafts().getComposerDraft(source)!.images[0]!;

  await userEvent.click(editor.getByRole("button", { name: "Project tag: Music Connect" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Move to a new thread" }));
  await expect.poll(() => router.state.location.pathname).toMatch(/^\/draft\//);
  const draftId = router.state.location.pathname.slice("/draft/".length);
  // The screenshot shows in the new draft, with its own preview so either draft can let go of it.
  await expect.element(pasted).toBeVisible();
  const moved = drafts().getComposerDraft(draftId as never)!;
  expect(moved.images.map((image) => image.name)).toEqual(["screenshot.png"]);
  expect(moved.images[0]?.file).toBe(sourceImage.file);
  expect(moved.images[0]?.previewUrl).not.toBe(sourceImage.previewUrl);
  expect(moved.prompt).toContain("See ");
  expect(drafts().getComposerDraft(source)?.prompt).toBe("Mine.");
  expect(drafts().getComposerDraft(source)?.images ?? []).toEqual([]);
});

it("routes Shift+Enter lines and their pasted screenshot together", async () => {
  const { editor, app, environment } = await openComposer("screenshot");
  using _environment = environment;
  await using _app = app;
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({
      attachmentId: "pending-screenshot",
      relativeUrl: "/upload",
      expiresAt: 4_102_444_800_000,
    }),
  );
  using _verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/pending-screenshot", expiresAt: 0 }),
  );
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const uploads: Blob[] = [];
  using _upload = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
    body,
  ) {
    if (!(body instanceof Blob)) throw new Error("Expected attachment upload bytes");
    uploads.push(body);
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  const launches: Array<{
    initialMessage: {
      text: string;
      attachments: Array<{ id: string; name: string; type: string }>;
      context?: OrchestrationMessageContext;
    };
  }> = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input) => {
    launches.push(input);
    return Effect.never;
  });
  await userEvent.keyboard("#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard("{Tab}fix audio{Shift>}{Enter}{/Shift}see ");
  const canvas = document.createElement("canvas");
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const data = new DataTransfer();
  data.items.add(new File([png], "screenshot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await expect
    .element(editor.getByRole("button", { name: /Image attachment, screenshot\.png, / }))
    .toBeVisible();
  await userEvent.keyboard("for context");
  expect(chips(editor)).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launches).toHaveLength(1));
  const { text, attachments, context } = launches[0]!.initialMessage;
  expect(attachments).toHaveLength(1);
  expect(attachments[0]?.name).toBe("screenshot.png");
  expect(attachments[0]?.type).toBe("image");
  expect(attachments[0]?.id).toBe("pending-screenshot");
  expect(uploads).toHaveLength(1);
  expect(await uploads[0]!.arrayBuffer()).toEqual(await png.arrayBuffer());
  expect(context?.records).toMatchObject([{ kind: "image", attachmentId: attachments[0]?.id }]);
  const projected = projectComposerContextForProvider({ text, records: context?.records ?? [] });
  expect(projected).toContain("Fix audio\nSee [Image: screenshot.png; ref=");
  expect(projected).toMatch(/\] for context$/m);
  expect(projected).not.toContain('unavailable="true"');
});

it("sends an untagged message exactly as before", async () => {
  const { app, environment } = await openComposer("plain");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("#123 plain{Enter}");
  // Untagged messages take the normal idle-thread path, including the typing grace period.
  await vi.waitFor(
    () => {
      const sent = dispatchedCommands().filter((command) => command.type === "message.dispatch");
      expect(sent.map((command) => command.text)).toEqual(["#123 plain"]);
    },
    { timeout: DEFAULT_TYPING_HOLD_TIMINGS.graceMs + 2_000 },
  );
  const dispatched = JSON.stringify(dispatchedCommands());
  expect(dispatched).not.toContain("Sent to");
  expect(dispatched).not.toContain("project-music");
});

it("opens a shared editor on typed selection and saves a pasted screenshot with the comment", async () => {
  const { editor, app, environment, thread } = await openComposer("citation");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("Keep this draft. ");
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await userEvent.tripleClick(answer);
  await expect.element(page.getByRole("button", { name: "Comment on selection" })).toBeVisible();
  await userEvent.keyboard("F");
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(comment).toHaveFocus();
  await expect.poll(() => comment.element().getBoundingClientRect().width).toBeGreaterThan(300);
  await expect.element(editor).not.toBeVisible();
  await userEvent.keyboard("ix this");
  await expect.element(comment).toHaveTextContent("Fix this");
  const canvas = document.createElement("canvas");
  canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const data = new DataTransfer();
  data.items.add(new File([png], "comment.png", { type: "image/png" }));
  comment
    .element()
    .dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  await expect.element(page.getByRole("img", { name: "comment.png" })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("Keep this draft.");
  await expect
    .element(editor.getByRole("button", { name: /Image attachment, comment\.png/ }))
    .toBeVisible();
  await userEvent.click(editor.getByRole("button", { name: "Edit citation comment" }));
  await expect.element(comment).toHaveTextContent("Fix this");
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(comment).not.toBeInTheDocument();
});

it("keeps composer controls visible and grows the editor as text adds lines", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await page.viewport(1280, 900);
  const { editor, app, environment, thread } = await openComposer("height");
  using _environment = environment;
  await using _app = app;
  const surface = editor.element().closest("[data-chat-composer-main-surface]")!;
  const footer = surface.querySelector<HTMLElement>("[data-chat-composer-footer]")!;
  const editorHeight = () => editor.element().getBoundingClientRect().height;
  const composerHeight = () => surface.getBoundingClientRect().height;
  const footerHeight = () => footer.getBoundingClientRect().height;
  const answer = page.getByText(`Answer 0 for ${thread.id}.`);
  await userEvent.click(answer);
  await expect.poll(footerHeight).toBeGreaterThan(0);
  const emptyEditorHeight = editorHeight();
  const emptyComposerHeight = composerHeight();
  await userEvent.hover(editor);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.click(editor);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.keyboard("First line");
  expect(editorHeight()).toBe(emptyEditorHeight);
  expect(composerHeight()).toBe(emptyComposerHeight);
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}Second line");
  await expect.poll(editorHeight).toBeGreaterThan(emptyEditorHeight);
  await expect.poll(composerHeight).toBeGreaterThan(emptyComposerHeight);
  const twoLineHeight = editorHeight();
  await userEvent.click(answer);
  expect(editorHeight()).toBe(twoLineHeight);
  expect(footerHeight()).toBeGreaterThan(0);
});

it("shares the addressed paragraph with an existing thread and keeps it in this conversation", async () => {
  appAtomRegistry.reset();
  const { editor, app, environment, thread } = await openComposer("share");
  using _environment = environment;
  await using _app = app;
  await userEvent.keyboard("Keep this here.{Shift>}{Enter}{/Shift}Simplify this for me. (#autoc");
  await expect
    .element(page.getByRole("option", { name: /Also send to Thread Autocorrect/ }))
    .toBeVisible();
  await userEvent.keyboard("{Tab}");
  expect(editor.element().querySelector("[data-share-thread]")).toBeTruthy();
  expect(editor.element().querySelector("[data-project-tag-block]")).toBeNull();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}And this stays here.{Enter}");
  await expect
    .poll(
      () =>
        dispatchedCommands()
          .filter((c) => c.type === "message.dispatch")
          .map((c) => [c.threadId, c.text]),
      { timeout: 6000 },
    )
    .toEqual([
      [thread.id, "Keep this here.\nSimplify this for me.\nAnd this stays here."],
      ["Autocorrect", "Simplify this for me."],
    ]);
});
