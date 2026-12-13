import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import Sidebar from "../../web/src/components/Sidebar";
import { SidebarProvider } from "../../web/src/components/ui/sidebar";
import { useThreadRouteTarget } from "../../web/src/hooks/useThreadRouteTarget";
import { useProjects, useQuietThreadShells, useThreadShell } from "../../web/src/state/entities";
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
