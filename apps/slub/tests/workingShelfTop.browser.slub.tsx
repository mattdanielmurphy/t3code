import appCss from "../../web/src/index.css?inline";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../web/test/render";
import { makeThreadFixture } from "../../web/src/test-fixtures";
import { useHandleNewThread } from "../../web/src/hooks/useHandleNewThread";
import { useNowMinute } from "../../web/src/hooks/useNowMinute";
import { useThreadRouteTarget } from "../../web/src/hooks/useThreadRouteTarget";
import { useProjects, useServerConfigs, useQuietThreadShells } from "../../web/src/state/entities";
import {
  createWorkspaceFocusController,
  workspaceAreaProps,
} from "../../web/src/lib/workspaceFocus";
import type { Project } from "../../web/src/types";
import Sidebar from "../../web/src/components/Sidebar";
import { sidebarThreadKeyAtY } from "../../web/src/components/Sidebar.logic";
import { SidebarProvider } from "../../web/src/components/ui/sidebar";

vi.mock("../../web/src/state/entities", { spy: true });
vi.mock("../../web/src/hooks/useHandleNewThread", { spy: true });
vi.mock("../../web/src/hooks/useNowMinute", { spy: true });
vi.mock("../../web/src/hooks/useThreadRouteTarget", { spy: true });
vi.mock("../../web/src/components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

const environmentId = EnvironmentId.make("local");
const project: Project = {
  id: ProjectId.make("app"),
  environmentId,
  title: "app",
  workspaceRoot: "/projects/app",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};

function thread(name: string, working = false): EnvironmentThreadShell {
  const runId = RunId.make(`run-${name}`);
  return makeThreadFixture({
    environmentId,
    projectId: project.id,
    id: ThreadId.make(name),
    title: name,
    ...(working
      ? {
          runtime: { status: "running", activeRunId: runId } as EnvironmentThreadShell["runtime"],
          latestRun: { runId, status: "running" } as EnvironmentThreadShell["latestRun"],
        }
      : {}),
  });
}

function mockSidebar(threads: EnvironmentThreadShell[]) {
  vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
  vi.mocked(useProjects).mockReturnValue([project]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "none" } as never);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: { environmentId, projectId: project.id },
    defaultProjectFallbackReady: true,
    handleNewThread: vi.fn().mockResolvedValue(null),
    routeDraftId: null,
    routeThreadRef: null,
  } as never);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([
      [
        environmentId,
        {
          scratchWorkspaceRoot: null,
          shellThreadFamilies: false,
        } as unknown as EnvironmentServerConfig,
      ],
    ]),
  );
}

it("keeps Working rows first and stuck to the top while the rest of the list scrolls", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const focusController = createWorkspaceFocusController(document);
  stack.defer(() => focusController.dispose());

  const active = Array.from({ length: 40 }, (_, index) => thread(`active-${index}`));
  let threads = [thread("working-a", true), thread("working-b", true), ...active];
  mockSidebar(threads);
  const ui = () => (
    <SidebarProvider
      {...workspaceAreaProps("sidebar", 0, "Threads")}
      style={{ height: 500, minHeight: 500 }}
    >
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>
  );
  await using screen = await render(ui());
  const container = screen.container;
  const shelf = () => container.querySelector<HTMLElement>("[data-sidebar-working-shelf]");
  const rowKeys = () =>
    [...container.querySelectorAll<HTMLElement>("li[data-thread-item]")].map(
      (row) => row.dataset.threadItem!,
    );
  const shelfKeys = () =>
    [...(shelf()?.querySelectorAll<HTMLElement>("li[data-thread-item]") ?? [])].map((row) =>
      row.dataset.threadItem!.split(":").at(-1),
    );
  await expect.poll(() => shelfKeys()).toEqual(["working-a", "working-b"]);
  // Working leads the list: its rows come before every other row.
  expect(
    rowKeys()
      .slice(0, 2)
      .map((key) => key.split(":").at(-1)),
  ).toEqual(["working-a", "working-b"]);

  const viewport = shelf()!.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  viewport.style.height = "360px";
  viewport.style.maxHeight = "360px";
  expect(viewport.scrollHeight).toBeGreaterThan(viewport.clientHeight * 2);
  const stuck = () =>
    Math.abs(shelf()!.getBoundingClientRect().top - viewport.getBoundingClientRect().top) < 1;
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const frame = viewport.getBoundingClientRect();
    return rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1;
  };

  // Scroll down, to the bottom, and back up: the Working rows never leave the screen.
  for (const top of [400, viewport.scrollHeight, 200]) {
    await act(() => viewport.scrollTo({ top }));
    expect(viewport.scrollTop).toBeGreaterThan(0);
    expect(stuck(), `Working shelf left the top at scrollTop ${viewport.scrollTop}`).toBe(true);
    for (const row of shelf()!.querySelectorAll("li[data-thread-item]")) {
      expect(visible(row)).toBe(true);
    }
  }

  // The rest stays reachable: at the bottom the last row shows below the shelf.
  await act(() => viewport.scrollTo({ top: viewport.scrollHeight }));
  const last = [...container.querySelectorAll("li[data-thread-item]")].at(-1)!;
  expect(visible(last)).toBe(true);
  expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    shelf()!.getBoundingClientRect().bottom - 1,
  );
  // A row revealed by keyboard or route stops below the shelf, not under it.
  const hidden = container.querySelector<HTMLElement>(`li[data-thread-item$=":active-10"]`)!;
  await act(() => hidden.scrollIntoView({ block: "nearest" }));
  expect(hidden.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    shelf()!.getBoundingClientRect().bottom - 1,
  );

  // Sweeps pick the row the pointer is on, not the one scrolled beneath the shelf.
  const list = shelf()!.parentElement!;
  const shelfRect = shelf()!.getBoundingClientRect();
  const firstShelfRow = shelf()!.querySelector<HTMLElement>("li[data-thread-item]")!;
  expect(
    sidebarThreadKeyAtY(list, firstShelfRow.getBoundingClientRect().top + 4)?.endsWith(
      ":working-a",
    ),
  ).toBe(true);
  const below = sidebarThreadKeyAtY(list, shelfRect.bottom + 2)!;
  const belowRow = container.querySelector<HTMLElement>(`li[data-thread-item="${below}"]`)!;
  expect(shelf()!.contains(belowRow)).toBe(false);
  expect(belowRow.getBoundingClientRect().bottom).toBeGreaterThan(shelfRect.bottom);

  // A thread that starts working joins the stuck shelf at the top.
  threads = threads.map((item) =>
    item.id === ThreadId.make("active-20") ? thread("active-20", true) : item,
  );
  mockSidebar(threads);
  await screen.rerender(ui());
  await expect.poll(() => shelfKeys()).toContain("active-20");
  // The row slides into place before the shelf settles at the top again.
  await expect.poll(stuck).toBe(true);
  await act(() => viewport.scrollTo({ top: 0 }));
  expect(shelf()!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    viewport.getBoundingClientRect().top - 1,
  );
});
