import "~/index.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import type { RightPanelSurface } from "~/rightPanelStore";
import { act, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { makeThreadFixture } from "../test-fixtures";
import { CommandPalette } from "./CommandPalette";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";
import { SidebarChromeFooter } from "./sidebar/SidebarChrome";
import { SidebarProvider } from "./ui/sidebar";

const LOCAL_ENVIRONMENT_ID = EnvironmentId.make("local");
const ACTIVE_THREAD = makeThreadFixture({
  environmentId: LOCAL_ENVIRONMENT_ID,
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  title: "Active thread",
});
const LOCAL_SERVER_CONFIG = {
  environment: {
    platform: { os: "darwin" },
    capabilities: {
      issues: true,
      projectCloneTracking: true,
    },
  },
  settings: { addProjectBaseDirectory: "/workspace/" },
  newProjectsRoot: "/workspace/",
};

const state = vi.hoisted(() => {
  let fullControls = false;
  let pullRequestsSupported = true;
  let issuesSupported = true;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    get fullControls() {
      return fullControls;
    },
    get pullRequestsSupported() {
      return pullRequestsSupported;
    },
    get issuesSupported() {
      return issuesSupported;
    },
    setFullControls(next: boolean) {
      fullControls = next;
      emit();
    },
    setCapabilities(next: { pullRequests: boolean; issues: boolean }) {
      pullRequestsSupported = next.pullRequests;
      issuesSupported = next.issues;
      emit();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock("../slubFullControls", () => ({
  useSlubFullControls: () => useSyncExternalStore(state.subscribe, () => state.fullControls),
}));

vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    primaryServerKeybindingsAtom: Atom.make(DEFAULT_RESOLVED_KEYBINDINGS),
  };
});
vi.mock("../hooks/useTheme", () => ({
  useRenderedAppearance: () => "light",
  useTheme: () => ({ theme: "t3-chat", resolvedTheme: "light", appearanceMode: "light" }),
}));
vi.mock("../hooks/useCustomThemes", () => ({ useCustomThemes: () => [] }));
vi.mock("../hooks/useEnvironmentTheme", () => ({ useEnvironmentThemeDefinitions: () => [] }));
vi.mock("../hooks/useSettings", async (original) => ({
  ...(await original<typeof import("../hooks/useSettings")>()),
  useClientSettings: (selector?: (settings: typeof DEFAULT_CLIENT_SETTINGS) => unknown) =>
    selector ? selector(DEFAULT_CLIENT_SETTINGS) : DEFAULT_CLIENT_SETTINGS,
  useUpdateEnvironmentSettings: () => () => undefined,
}));
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({ scratchEnvironmentId: () => null }),
}));
vi.mock("../hooks/useNewProject", () => ({ useNewProject: () => async () => undefined }));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: ACTIVE_THREAD,
    defaultProjectRef: null,
    handleNewThread: async () => undefined,
  }),
  useNewThreadHandler: () => async () => undefined,
}));
vi.mock("../hooks/useOpenPanelPullRequestUrl", () => ({ useOpenPanelPullRequestUrl: () => null }));
vi.mock("../connection/useDesktopLocalBootstraps", () => ({ useDesktopLocalBootstraps: () => [] }));
vi.mock("../state/environments", async (original) => ({
  ...(await original<typeof import("../state/environments")>()),
  usePullRequestsSupported: () =>
    useSyncExternalStore(state.subscribe, () => state.pullRequestsSupported),
  useIssuesSupported: () => useSyncExternalStore(state.subscribe, () => state.issuesSupported),
  useEnvironments: () => ({
    environments: [
      {
        environmentId: LOCAL_ENVIRONMENT_ID,
        label: "Local",
        connection: { phase: "connected" },
        entry: { target: { _tag: "PrimaryConnectionTarget" } },
        serverConfig: LOCAL_SERVER_CONFIG,
      },
    ],
  }),
  usePrimaryEnvironmentId: () => LOCAL_ENVIRONMENT_ID,
  useEnvironmentProviders: () => new Map(),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => [],
  useThreadShells: () => [],
  useVisibleThreadShells: () => [],
  useHiddenThreadKeys: () => new Set(),
  useAnyEnvironmentHiding: () => false,
  useEnvironmentThreadRefs: () => [],
  useServerConfigs: () => new Map([[LOCAL_ENVIRONMENT_ID, LOCAL_SERVER_CONFIG]]),
  waitForProject: async () => undefined,
}));
vi.mock("../state/queries", async (original) => ({
  ...(await original<typeof import("../state/queries")>()),
  useThreadSearch: (_environmentIds: unknown, query: string) => ({
    matches: [],
    query,
    isPending: false,
  }),
}));

const DIFF_SURFACE: RightPanelSurface = { id: "diff", kind: "diff" };
const PR_SURFACE: RightPanelSurface = {
  id: "pull-request:owner/repo#42",
  kind: "pull-request",
  projectId: ProjectId.make("project-1"),
  repository: "owner/repo",
  number: 42,
};
const ISSUE_SURFACE: RightPanelSurface = {
  id: "issue:github:owner/repo#7",
  kind: "issue",
  projectId: ProjectId.make("project-1"),
  tracker: "github",
  scope: "owner/repo",
  key: "7",
};

function rightPanelProps(overrides: Partial<RightPanelTabsProps> = {}): RightPanelTabsProps {
  const noop = () => {};
  return {
    mode: "inline",
    open: true,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: false,
      isDesktop: true,
    }),
    surfaces: [DIFF_SURFACE],
    environmentId: LOCAL_ENVIRONMENT_ID,
    activeSurfaceId: DIFF_SURFACE.id,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
    children: null,
    ...overrides,
  };
}

function resetWorkspace() {
  state.setFullControls(false);
  state.setCapabilities({ pullRequests: true, issues: true });
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
}

describe("desktop PR/Issues visibility", () => {
  it("hides PR and Issues sidebar navigation under simplified controls while preserving explicit routes and full controls", async () => {
    resetWorkspace();
    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeFooter />
      </SidebarProvider>,
      { router: "/" },
    );

    await expect.element(screen.getByRole("button", { name: "Settings" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Usage" })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Pull requests" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Issues" })).not.toBeInTheDocument();

    // Navigating directly to /pull-requests or /issues still works and shows the Back control.
    await screen.router!.navigate({ href: "/pull-requests" });
    await expect.element(screen.getByRole("button", { name: "Back" })).toBeVisible();
    await screen.router!.navigate({ href: "/issues" });
    await expect.element(screen.getByRole("button", { name: "Back" })).toBeVisible();

    await screen.router!.navigate({ href: "/" });
    await act(() => {
      state.setFullControls(true);
    });

    await expect.element(screen.getByRole("button", { name: "Pull requests" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Issues" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Pull requests" }));
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/pull-requests"));

    // Server capabilities still govern visibility when full controls are enabled.
    await screen.router!.navigate({ href: "/" });
    await act(() => {
      state.setCapabilities({ pullRequests: false, issues: false });
    });
    await expect
      .element(screen.getByRole("button", { name: "Pull requests" }))
      .not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Issues" })).not.toBeInTheDocument();
  });

  it("hides PR and Linked items in the right panel empty state and header add menu under simplified controls, while preserving open PR/issue tabs", async () => {
    resetWorkspace();
    const onAddPullRequest = vi.fn();
    const onAddPullRequests = vi.fn();

    {
      await using screen = await render(
        <RightPanelTabs
          {...rightPanelProps({
            surfaces: [],
            activeSurfaceId: null,
            onAddPullRequest,
            onAddPullRequests,
          })}
        />,
      );

      await expect.element(screen.getByRole("button", { name: /Browser/ })).toBeVisible();
      await expect.element(screen.getByRole("button", { name: /Terminal/ })).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: /Pull request/ }))
        .not.toBeInTheDocument();
      await expect
        .element(screen.getByRole("button", { name: /Linked items/ }))
        .not.toBeInTheDocument();

      await userEvent.keyboard("pl");
      expect(onAddPullRequest).not.toHaveBeenCalled();
      expect(onAddPullRequests).not.toHaveBeenCalled();

      await act(() => {
        state.setFullControls(true);
      });
      await expect.element(screen.getByRole("button", { name: /Pull request/ })).toBeVisible();
      await expect.element(screen.getByRole("button", { name: /Linked items/ })).toBeVisible();
    }

    state.setFullControls(false);
    {
      await using screen = await render(
        <RightPanelTabs
          {...rightPanelProps({
            surfaces: [PR_SURFACE, ISSUE_SURFACE],
            activeSurfaceId: PR_SURFACE.id,
          })}
        />,
      );

      // Already-open contextual PR and issue tabs remain visible.
      await expect.element(screen.getByRole("button", { name: "#42" })).toBeVisible();
      await expect.element(screen.getByRole("button", { name: "#7" })).toBeVisible();

      await userEvent.click(screen.getByRole("button", { name: "Add panel surface" }));
      await expect.element(page.getByRole("menuitem", { name: /Terminal/ })).toBeVisible();
      await expect
        .element(page.getByRole("menuitem", { name: /Pull request/ }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole("menuitem", { name: /Linked items/ }))
        .not.toBeInTheDocument();

      await userEvent.keyboard("{Escape}");
      await act(() => {
        state.setFullControls(true);
      });

      await userEvent.click(screen.getByRole("button", { name: "Add panel surface" }));
      await expect.element(page.getByRole("menuitem", { name: /Pull request/ })).toBeVisible();
      await expect.element(page.getByRole("menuitem", { name: /Linked items/ })).toBeVisible();
    }
  });

  it("hides PR and Issues command palette actions under simplified controls and restores them with full controls", async () => {
    resetWorkspace();
    const openAndType = async (text: string) => {
      await act(() => {
        openCommandPalette();
      });
      const input = page.getByPlaceholder("Search commands, projects, and threads...");
      await expect.element(input).toBeVisible();
      await userEvent.clear(input);
      await userEvent.fill(input, text);
    };

    await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
      router: `/${LOCAL_ENVIRONMENT_ID}/${ACTIVE_THREAD.id}`,
    });

    await openAndType(">go to file");
    await expect.element(page.getByText("Go to file")).toBeVisible();

    await openAndType(">pull");
    await expect.element(page.getByText("Open pull requests")).not.toBeInTheDocument();
    await expect.element(page.getByText("Link pull request to thread")).not.toBeInTheDocument();
    await expect.element(page.getByText("Show linked items")).not.toBeInTheDocument();

    await openAndType(">issues");
    await expect.element(page.getByText("Open issues")).not.toBeInTheDocument();

    await act(() => {
      state.setFullControls(true);
    });

    await openAndType(">pull");
    await expect.element(page.getByText("Open pull requests")).toBeVisible();
    await expect.element(page.getByText("Link pull request to thread")).toBeVisible();

    await openAndType(">linked");
    await expect.element(page.getByText("Show linked items")).toBeVisible();

    await openAndType(">issues");
    await expect.element(page.getByText("Open issues")).toBeVisible();
  });
});
