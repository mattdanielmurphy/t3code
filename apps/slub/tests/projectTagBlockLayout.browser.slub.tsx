import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { AppRoot } from "../../web/src/AppRoot";
import "../../web/src/components/ChatView";
import "../../web/src/index.css";
import { __setClientSettingsForTests } from "../../web/src/hooks/useSettings";
import { setAppearanceMode, setTheme } from "../../web/src/hooks/useTheme";
import { getRouter } from "../../web/src/router";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../web/test/fakeEnvironment";
import { render } from "../../web/test/render";
import { threadColors } from "../projectThread";

vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../web/test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

function firstTextRect(paragraph: Element): DOMRect {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.parentElement?.closest("[data-project-tag-marker]")) {
        return NodeFilter.FILTER_REJECT;
      }
      return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const textNode = walker.nextNode();
  if (!textNode) throw new Error("Expected text node in tagged paragraph");
  const range = document.createRange();
  range.selectNodeContents(textNode);
  return range.getBoundingClientRect();
}

it("aligns project text with the surrounding editor and keeps Markdown live in the soft panel", async () => {
  const thread = threadWithHistory("project-block-layout", 1);
  const extraProjects = [
    {
      id: ProjectId.make("project-music"),
      title: "Music Connect",
      projectIcon: { kind: "monogram", text: "MC", color: "blue" },
    },
    {
      id: ProjectId.make("project-notes"),
      title: "Notes",
      projectIcon: { kind: "monogram", text: "N", color: "rose" },
    },
  ] as const;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    extraProjects,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await page.viewport(1280, 900);
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Intro{Shift>}{Enter}{/Shift}#mc");
  await expect.element(page.getByRole("option", { name: "Music Connect" })).toBeVisible();
  await userEvent.keyboard(
    "{Enter}Fix audio and check the mixer gain across all active channels in this view{Shift>}{Enter}{/Shift}And levels.{Shift>}{Enter}{Enter}{/Shift}#notes",
  );
  await expect.element(page.getByRole("option", { name: "Notes" })).toBeVisible();
  await userEvent.keyboard("{Enter}Check sync");

  const blocks = Array.from(
    editor.element().querySelectorAll<HTMLElement>("[data-project-tag-block]"),
  );
  expect(blocks).toHaveLength(3);

  const [firstLine, secondLine, secondBlock] = blocks as [HTMLElement, HTMLElement, HTMLElement];
  // Contiguous lines of the same block form one panel; a new block starts its own panel.
  expect(firstLine.hasAttribute("data-project-tag-block-start")).toBe(true);
  expect(firstLine.hasAttribute("data-project-tag-block-end")).toBe(false);
  expect(secondLine.hasAttribute("data-project-tag-block-start")).toBe(false);
  expect(secondLine.hasAttribute("data-project-tag-block-end")).toBe(true);
  expect(secondBlock.hasAttribute("data-project-tag-block-start")).toBe(true);
  expect(secondBlock.hasAttribute("data-project-tag-block-end")).toBe(true);

  const viewport = editor.element();
  function expectPanelsToFit() {
    expect(viewport.scrollWidth).toBe(viewport.clientWidth);
    const left = viewport.getBoundingClientRect().left + viewport.clientLeft;
    for (const block of viewport.querySelectorAll("[data-project-tag-block]")) {
      const rect = block.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(left - 0.5);
      expect(rect.right).toBeLessThanOrEqual(left + viewport.clientWidth + 0.5);
    }
  }
  expectPanelsToFit();

  const root = document.documentElement;
  setTheme("slub");
  using _resetMode = { [Symbol.dispose]: () => setAppearanceMode("light") };

  for (const mode of ["light", "dark"] as const) {
    setAppearanceMode(mode);
    await expect.poll(() => root.classList.contains("dark")).toBe(mode === "dark");

    const firstStyle = getComputedStyle(firstLine);
    const secondStyle = getComputedStyle(secondLine);
    const panelColor = (block: HTMLElement) =>
      getComputedStyle(
        block.querySelector("[data-project-tag-marker], [data-project-tag-continuation-marker]")!,
        "::before",
      ).backgroundColor;
    await expect.poll(() => panelColor(firstLine)).toBe(threadColors("blue", mode).canvas);
    expect(panelColor(secondLine)).toBe(panelColor(firstLine));
    expect(panelColor(secondBlock)).toBe(threadColors("rose", mode).canvas);
    expect(parseFloat(firstStyle.borderLeftWidth)).toBe(0);
    expect(parseFloat(firstStyle.borderTopLeftRadius)).toBeGreaterThanOrEqual(6);
    expect(parseFloat(secondStyle.borderBottomLeftRadius)).toBeGreaterThanOrEqual(6);

    const marker = firstLine.querySelector<HTMLElement>("[data-project-tag-marker]")!;
    const markerRect = marker.getBoundingClientRect();
    const line1Text = firstTextRect(firstLine);
    const line2Text = firstTextRect(secondLine);

    expect(markerRect.bottom).toBeLessThanOrEqual(line1Text.top + 2);
    expect(Math.abs(line1Text.left - line2Text.left)).toBeLessThanOrEqual(2);
    expect(
      Math.abs(firstTextRect(editor.element().firstElementChild!).left - line1Text.left),
    ).toBeLessThanOrEqual(2);
    expect(firstLine.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      secondLine.getBoundingClientRect().top + 1,
    );
    // Separate block is visually separated below the first panel.
    expect(secondBlock.getBoundingClientRect().top).toBeGreaterThan(
      secondLine.getBoundingClientRect().bottom,
    );
    // Marker sits cleanly at the left inner edge of the soft filled panel, not floating mid-column.
    const blockRect = firstLine.getBoundingClientRect();
    expect(markerRect.left - blockRect.left).toBeGreaterThanOrEqual(6);
    expect(markerRect.left - blockRect.left).toBeLessThanOrEqual(14);
    await page.screenshot({
      path: `../../slub/tmp/project-block-layout/project-block-${mode}.png`,
    });
  }

  await userEvent.keyboard("{Shift>}{Enter}{/Shift}## Timing");
  expect(editor.element().querySelector("h2[data-project-tag-block]")?.textContent).toBe("Timing");
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}- compare **sync**");
  expect(editor.element().querySelector("ul:has([data-project-tag-block])")).not.toBeNull();
  await userEvent.keyboard("{Shift>}{Enter}{/Shift}check timing");
  const taggedList = editor.element().querySelector("ul:has([data-project-tag-block])")!;
  expect(taggedList.querySelectorAll("li")).toHaveLength(2);
  expect(taggedList.querySelector("strong")?.textContent).toBe("sync");
  await userEvent.keyboard("{Shift>}{Enter}{Enter}{/Shift}");
  const selectedBlock = () => window.getSelection()?.anchorNode?.parentElement;
  expect(selectedBlock()?.closest("li"), selectedBlock()?.outerHTML).toBeNull();
  await userEvent.keyboard("- outside");
  const items = [...editor.element().querySelectorAll("li")];
  expect(items.at(-1)?.textContent?.trim().toLowerCase()).toBe("outside");
  expect(items.at(-1)?.querySelector("[data-project-tag-block]")).toBeNull();
  expectPanelsToFit();
  await page.screenshot({ path: "../../slub/tmp/project-block-layout/project-block-markdown.png" });
  await page.viewport(420, 800);
  expectPanelsToFit();
});
