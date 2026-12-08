import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import {
  openUseInAnotherApp,
  UseInAnotherAppDialogHost,
} from "../../web/src/components/mcp/UseInAnotherAppDialog";
import { AppAtomRegistryProvider } from "../../web/src/rpc/atomRegistry";
import { EnvironmentId, mcpClientScopes } from "@t3tools/contracts";
import * as Result from "effect/Result";

vi.mock("~/state/server", () => ({ serverEnvironment: {} }));
vi.mock("~/state/relay", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const discoveryAtom = Atom.make({ environments: new Map(), error: Option.none() });
  return {
    relayEnvironmentDiscovery: { stateValueAtom: discoveryAtom, refresh: {} },
  };
});
vi.mock("~/state/peerLinks", () => ({ peerLinkEnvironment: {} }));
vi.mock("~/cloud/linkEnvironmentAtoms", () => ({ checkReachability: {}, readLinkState: {} }));
vi.mock("~/cloud/useT3ConnectTurnOn", () => ({ useT3ConnectTurnOn: () => ({}) }));
vi.mock("~/components/clerk/useT3ConnectAuthPrompt", () => ({
  useT3ConnectAuthPrompt: () => ({}),
}));
const mint = vi.hoisted(() => vi.fn());
vi.mock("~/state/peerPairingCode", () => ({ mintMcpApprovalCodeOn: mint }));
vi.mock("~/components/settings/useAccessEnvironment", () => ({
  useAccessEnvironment: () => ({
    label: "Test Mac",
    environment: {
      label: "Test Mac",
      environmentId: "test-mac",
      connection: { phase: "connected" },
      serverConfig: {
        environment: { capabilities: { mcpApprovalCodes: true, mcpHostedApproval: false } },
      },
    },
  }),
}));
vi.mock("@clerk/react", async (original) => ({
  ...(await original<typeof import("@clerk/react")>()),
  useAuth: () => ({ isSignedIn: true }),
}));
vi.mock("~/cloud/publicConfig", async (original) => ({
  ...(await original<typeof import("../../web/src/cloud/publicConfig")>()),
  hasCloudPublicConfig: () => true,
}));
vi.mock("~/cloud/useCloudLinkController", () => ({
  useCloudLinkController: () => ({
    linkState: {
      data: { linked: true, tunnelHostname: "slub-tunnel.example" },
      error: null,
      refresh() {},
    },
  }),
}));
vi.mock("~/cloud/cloudLinkState", () => ({ readCachedCloudLinkState: () => null }));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({
    _tag: "Success",
    value: { status: "reachable", checkedAt: "test" },
  }),
}));
vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => "test-mac",
  useEnvironmentIdentities: () => [],
}));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: () => true,
  useEnvironmentSessionState: () => ({
    data: { authenticated: true, permissions: mcpClientScopes("read-only") },
  }),
}));
vi.mock("~/state/managedPolicy", () => ({ useManagedPolicy: () => undefined }));
vi.mock("~/state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));

it("offers Get code for ChatGPT at the level the device can grant", async () => {
  mint.mockResolvedValue(
    Result.succeed({
      credential: "test-only",
      expiresAt: { epochMilliseconds: Date.now() + 60000 },
    }),
  );
  await using screen = await render(
    <AppAtomRegistryProvider>
      <button onClick={() => openUseInAnotherApp(EnvironmentId.make("test-mac"))}>
        Open MCP setup
      </button>
      <UseInAnotherAppDialogHost />
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("button", { name: "Open MCP setup" }).click();
  await expect
    .element(page.getByRole("dialog", { name: /Use Slub Code in another app/ }))
    .toBeVisible();
  await page.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect.element(page.getByRole("heading", { name: "What can ChatGPT do?" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Get code" }).click();
  expect(mint).toHaveBeenCalledWith("test-mac", "read-only");
  await expect.element(page.getByText("test-only")).toBeVisible();
});
