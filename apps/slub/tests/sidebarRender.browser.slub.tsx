import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import { act } from "react";
import { expect, it, vi } from "vite-plus/test";
import Sidebar from "../../web/src/components/Sidebar";
import { SidebarProvider } from "../../web/src/components/ui/sidebar";
import { useThreadRouteTarget } from "../../web/src/hooks/useThreadRouteTarget";
import {
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
  useThreadShell,
} from "../../web/src/state/entities";
import { makeThreadFixture } from "../../web/src/test-fixtures";
import { render } from "../../web/test/render";

vi.mock("../../web/src/state/entities", { spy: true });
vi.mock("../../web/src/hooks/useThreadRouteTarget", { spy: true });
vi.mock("../../web/src/hooks/useNowMinute", () => ({ useNowMinute: () => "2026-01-01T00:00" }));
vi.mock("../../web/src/components/sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

it("switches the active thread without rendering an unrelated sidebar row", async () => {
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("example");
  const threads = ["first", "second", "untouched"].map((name) =>
    makeThreadFixture({ id: ThreadId.make(name), title: name, environmentId, projectId }),
  );
  vi.mocked(useProjects).mockReturnValue([
    {
      id: projectId,
      environmentId,
      title: "Example",
      workspaceRoot: "/projects/example",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      scripts: [],
    },
  ]);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  const tree = (threadId: ThreadId) => {
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId, threadId },
    });
    return (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
  };
  const rendered = () =>
    new Set(vi.mocked(useThreadShell).mock.calls.map(([ref]) => ref?.threadId));
  await using screen = await render(tree(threads[0]!.id));
  expect(rendered()).toContain(threads[2]!.id);
  vi.mocked(useThreadShell).mockClear();
  await screen.rerender(tree(threads[1]!.id));
  expect(rendered()).toContain(threads[0]!.id);
  expect(rendered()).toContain(threads[1]!.id);
  expect(rendered()).not.toContain(threads[2]!.id);
});

it("keeps one chain through settlement, drafting, a new task, and opting out", async () => {
  const environmentId = EnvironmentId.make("local");
  const projectId = ProjectId.make("trial");
  const time = "2026-01-01T00:00:00.000Z";
  vi.mocked(useProjects).mockReturnValue([
    {
      id: projectId,
      environmentId,
      title: "Project",
      workspaceRoot: "/projects/trial",
      repositoryIdentity: null,
      defaultModelSelection: null,
      createdAt: time,
      updatedAt: time,
      scripts: [],
    },
  ]);
  const trial = (enabled: boolean) =>
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          environmentId,
          {
            settings: { slubProjectChainIds: enabled ? [projectId] : [] },
            scratchWorkspaceRoot: null,
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
  const settled = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("older"),
    title: "Older task",
    latestUserAuthoredMessageAt: time,
    settledOverride: "settled",
    settledAt: time,
  });
  const draft = makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make("draft"),
    title: "Draft",
    latestUserAuthoredMessageAt: null,
    latestUserMessageAt: null,
  });
  const tree = () => (
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>
  );
  trial(true);
  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: { environmentId, threadId: settled.id },
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([settled]);
  await using screen = await render(tree());
  const row = () => screen.container.querySelector('[data-testid="project-chain"]');
  expect(row()?.textContent).toContain("Settled");
  vi.mocked(useQuietThreadShells).mockReturnValue([settled, draft]);
  await screen.rerender(tree());
  expect(row()?.textContent).toContain("Settled");
  const current = {
    ...draft,
    title: "New work",
    latestUserAuthoredMessageAt: "2026-03-01T00:00:00.000Z",
  };
  vi.mocked(useQuietThreadShells).mockReturnValue([settled, current]);
  await screen.rerender(tree());
  expect(screen.container.querySelectorAll('[data-testid="project-chain"]')).toHaveLength(1);
  expect(row()?.querySelector("summary")?.textContent).toBe("New work");
  expect(row()?.querySelectorAll("details button")).toHaveLength(0);
  await act(async () => {
    const details = row()!.querySelector("details")!;
    const toggled = new Promise<void>((resolve) =>
      details.addEventListener("toggle", () => resolve(), { once: true }),
    );
    details.open = true;
    await toggled;
  });
  expect(row()?.textContent).toContain("Older task");
  expect(row()?.textContent).not.toContain("Settled");
  trial(false);
  await screen.rerender(tree());
  expect(row()).toBeNull();
});
