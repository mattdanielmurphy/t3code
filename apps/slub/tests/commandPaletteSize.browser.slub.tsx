import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../web/src/index.css";
import { act, render } from "../../web/test/render";
import { openCommandPalette } from "../../web/src/commandPaletteBus";
import { dispatchCommandPalette, useCommandPaletteStore } from "../../web/src/commandPaletteStore";
import { CommandPalette } from "../../web/src/components/CommandPalette";
import { makeThreadFixture } from "../../web/src/test-fixtures";
import type { ActiveProjectTarget } from "../../web/src/hooks/useActiveProjectTarget";
import type { Project, Thread } from "../../web/src/types";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  fileTarget: null as ActiveProjectTarget | null,
}));
vi.mock("../../web/src/hooks/useActiveProjectTarget", () => ({
  useActiveProjectTarget: () => entities.fileTarget,
}));
vi.mock("../../web/src/components/files/projectFilesQueryState", async (original) => ({
  ...(await original<typeof import("../../web/src/components/files/projectFilesQueryState")>()),
  useProjectFilePickerQuery: () => ({
    entries: Array.from({ length: 80 }, (_, index) => ({
      kind: "file" as const,
      path: `src/file-${String(index + 1).padStart(2, "0")}.ts`,
    })),
    error: null,
    isPending: false,
    matchedQuery: "",
  }),
}));
vi.mock("../../web/src/state/entities", async (original) => ({
  ...(await original<typeof import("../../web/src/state/entities")>()),
  useProjects: () => entities.projects,
  useVisibleThreadShells: () => entities.threads,
  useDelegatedUnderParent: () => new Set<string>(),
}));

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("muzak");

function seedMuzak() {
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  entities.fileTarget = null;
  entities.projects = [
    {
      id: projectId,
      environmentId,
      title: "Muzak",
      workspaceRoot: "/work/muzak",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-03-01T00:00:00.000Z",
      updatedAt: "2026-03-01T00:00:00.000Z",
      scripts: [],
    },
  ];
  entities.threads = Array.from({ length: 24 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return makeThreadFixture({
      id: ThreadId.make(`mix-${number}`),
      environmentId,
      projectId,
      title: `Mix ${number}`,
      latestUserMessageAt: `2026-03-${number}T00:00:00.000Z`,
    });
  });
}

/** Layout sizes, which the open animation's scale does not change. */
function paletteBox() {
  const popup = page.getByTestId("command-palette").element() as HTMLElement;
  const footer = popup.querySelector<HTMLElement>('[data-slot="command-footer"]')!;
  return {
    top: popup.offsetTop,
    width: popup.offsetWidth,
    height: popup.offsetHeight,
    spaceBelow: window.innerHeight - popup.offsetTop - popup.offsetHeight,
    footerGap: popup.clientHeight - footer.offsetTop - footer.offsetHeight,
  };
}

function fullyVisibleThreadRows() {
  const popup = page.getByTestId("command-palette").element();
  const scroller = popup.querySelector('[data-slot="command-list"]')!.getBoundingClientRect();
  return [...popup.querySelectorAll('[role="option"]')].filter((row) => {
    const box = row.getBoundingClientRect();
    return (
      /Mix \d\d/.test(row.textContent ?? "") &&
      box.top >= scroller.top &&
      box.bottom <= scroller.bottom
    );
  }).length;
}

it("shows many more results on desktop and keeps its size as the query changes", async () => {
  seedMuzak();
  await page.viewport(1440, 900);
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

  openCommandPalette({ query: "muzak" });
  await expect.element(page.getByRole("option", { name: /Mix 24/ })).toBeVisible();
  const full = paletteBox();
  expect(full).toEqual({ top: 90, width: 672, height: 720, spaceBelow: 90, footerGap: 0 });
  // Upstream's 420 px palette fits two full thread rows under the same project and suggestion rows.
  await vi.waitFor(() => expect(fullyVisibleThreadRows()).toBeGreaterThanOrEqual(8));

  const input = page.getByPlaceholder("Search commands, projects, and threads...");
  await userEvent.fill(input, "Mix 07");
  await expect.element(page.getByRole("option", { name: /Mix 07/ })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /Mix 24/ })).not.toBeInTheDocument();
  expect(paletteBox()).toEqual(full);

  await userEvent.fill(input, "zzzz no such thing");
  await expect.element(page.getByRole("option")).not.toBeInTheDocument();
  expect(paletteBox()).toEqual(full);

  for (const mode of ["files", "content"] as const) {
    await act(() => {
      dispatchCommandPalette({
        _tag: "OpenChildSearch",
        mode,
        context: { query: "", linkedThreadSearch: null },
      });
    });
    await expect
      .element(page.getByTestId("command-palette"))
      .toHaveAttribute("data-palette-mode", mode);
    expect(paletteBox()).toEqual(full);
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByTestId("command-palette"))
      .toHaveAttribute("data-palette-mode", "command");
  }
});

it("fills the palette with file results and scrolls them above the footer", async () => {
  seedMuzak();
  entities.fileTarget = {
    environmentId,
    cwd: "/work/muzak",
    projectName: "Muzak",
    threadRef: { environmentId, threadId: ThreadId.make("mix-01") },
  };
  await page.viewport(1440, 900);
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

  openCommandPalette({});
  await act(() => {
    dispatchCommandPalette({
      _tag: "OpenChildSearch",
      mode: "files",
      context: { query: "", linkedThreadSearch: null },
    });
  });
  await expect.element(page.getByRole("option", { name: /file-01/ })).toBeVisible();
  expect(paletteBox()).toEqual({ top: 90, width: 672, height: 720, spaceBelow: 90, footerGap: 0 });
  const popup = page.getByTestId("command-palette").element();
  const results = popup.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  const footer = popup.querySelector('[data-slot="command-footer"]')!;
  expect(results.clientHeight).toBeGreaterThan(600);
  expect(results.scrollHeight).toBeGreaterThan(results.clientHeight);
  // Half a pixel of slack for the open animation's scale.
  expect(results.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    footer.getBoundingClientRect().top + 0.5,
  );
});

it("stays inside short windows and keeps the upstream size in narrow ones", async () => {
  seedMuzak();
  await page.viewport(1100, 560);
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

  openCommandPalette({ query: "muzak" });
  await expect.element(page.getByRole("option", { name: /Mix 24/ })).toBeVisible();
  expect(paletteBox()).toEqual({ top: 56, width: 672, height: 448, spaceBelow: 56, footerGap: 0 });

  // Arrowing past the fold still scrolls the highlighted row into the shorter list.
  await userEvent.keyboard(
    "{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}",
  );
  await vi.waitFor(() => {
    const popup = page.getByTestId("command-palette").element();
    const active = popup.querySelector('[role="option"][data-active]')!.getBoundingClientRect();
    const scroller = popup.querySelector('[data-slot="command-list"]')!.getBoundingClientRect();
    expect(active.top).toBeGreaterThanOrEqual(scroller.top);
    expect(active.bottom).toBeLessThanOrEqual(scroller.bottom);
  });

  await page.viewport(560, 800);
  await vi.waitFor(() => {
    const narrow = paletteBox();
    expect(narrow.height).toBeLessThanOrEqual(420);
    expect(narrow.width).toBeLessThanOrEqual(576);
    expect(narrow.footerGap).toBe(0);
  });
});
