import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render, stubGlobal } from "../../../test/render";
import type { AddEnvironmentPrefill } from "~/state/linkedThreadView";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const mocks = vi.hoisted(() => ({
  connectPairing: vi.fn<() => Promise<AtomCommandResult<EnvironmentId, Error>>>(),
  connectSshEnvironment: vi.fn<() => Promise<AtomCommandResult<void, Error>>>(async () =>
    AsyncResult.success(undefined),
  ),
  refresh: () => {},
}));

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) => command) as never,
}));
vi.mock(import("~/connection/onboarding"), async (original) => ({
  ...(await original()),
  connectSshEnvironment: mocks.connectSshEnvironment as never,
  connectPairing: mocks.connectPairing as never,
}));
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: [],
    isPending: false,
    error: null,
    refresh: mocks.refresh,
  })) as never,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useRelayEnvironmentDiscovery: (() => ({ environments: new Map() })) as never,
}));
vi.mock(import("~/state/server"), async (original) => ({
  ...(await original()),
  primaryServerKeybindingsAtom: Atom.make([]) as never,
}));

import { AddEnvironmentDialog } from "./AddEnvironmentDialog";

const otherMac: AddEnvironmentPrefill = {
  environmentId: EnvironmentId.make("other-mac"),
  label: "MacBook Pro",
  host: "http://other-mac.example.test:3773",
  reason: "link_access",
  thisMac: true,
  otherMac: true,
};

function Owner({ prefill }: { readonly prefill?: AddEnvironmentPrefill }) {
  const [open, setOpen] = useState(prefill !== undefined);
  const [error, setError] = useState<string | null>(null);
  return (
    <AppAtomRegistryProvider>
      <AddEnvironmentDialog
        open={open}
        prefill={prefill ?? null}
        routeTarget={null}
        error={error}
        savedEnvironments={[]}
        onOpenChange={setOpen}
        onErrorChange={setError}
      />
    </AppAtomRegistryProvider>
  );
}

function setup() {
  mocks.connectSshEnvironment.mockClear();
  return stubGlobal("desktopBridge", {});
}

const remoteCard = () => page.getByRole("button", { name: /Remote link/ });
const sshCard = () => page.getByRole("button", { name: /^SSH/ });

async function openDialogOnSsh() {
  await userEvent.click(page.getByRole("button", { name: "Add environment" }));
  await userEvent.click(sshCard());
  await expect.element(sshCard()).toHaveAttribute("aria-pressed", "true");
}

async function expectDefaultModeAfterReopen() {
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Add environment" }));
  await expect.element(remoteCard()).toHaveAttribute("aria-pressed", "true");
  await expect.element(sshCard()).toHaveAttribute("aria-pressed", "false");
  await expect.element(page.getByPlaceholder("backend.example.com")).toBeInTheDocument();
}

describe("AddEnvironmentDialog", () => {
  it("reopens on Remote link after adding an SSH environment", async () => {
    using _bridge = setup();
    await using _screen = await render(<Owner />);

    await openDialogOnSsh();
    await userEvent.fill(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: "Add environment" }),
    );
    expect(mocks.connectSshEnvironment).toHaveBeenCalledOnce();

    await expectDefaultModeAfterReopen();
  });

  it("drops an SSH error when switching to Remote link", async () => {
    using _bridge = setup();
    await using _screen = await render(<Owner />);

    mocks.connectSshEnvironment.mockResolvedValueOnce(
      AsyncResult.failure(Cause.fail(new Error("ssh: connection refused"))),
    );
    await openDialogOnSsh();
    await userEvent.type(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: "Add environment" }),
    );
    await expect.element(page.getByText(/connection refused/)).toBeInTheDocument();

    await userEvent.click(remoteCard());
    await expect.element(page.getByText(/connection refused/)).not.toBeInTheDocument();
  });

  it("clears the form after dismissing it on SSH", async () => {
    using _bridge = setup();
    await using _screen = await render(<Owner />);

    await openDialogOnSsh();
    await userEvent.click(remoteCard());
    await userEvent.fill(page.getByPlaceholder("backend.example.com"), "devbox.example.com");
    await userEvent.fill(page.getByPlaceholder("PAIRCODE"), "PAIRCODE");
    await userEvent.click(sshCard());
    await userEvent.fill(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.fill(page.getByPlaceholder("root"), "maria");
    await userEvent.fill(page.getByPlaceholder("22"), "2222");
    await userEvent.keyboard("{Escape}");

    await expectDefaultModeAfterReopen();
    await expect.element(page.getByPlaceholder("backend.example.com")).toHaveValue("");
    await expect.element(page.getByPlaceholder("PAIRCODE")).toHaveValue("");
    await userEvent.click(sshCard());
    await expect.element(page.getByPlaceholder("Search hosts or type devbox")).toHaveValue("");
    await expect.element(page.getByPlaceholder("root")).toHaveValue("");
    await expect.element(page.getByPlaceholder("22")).toHaveValue("");

    let finishConnection!: (result: AtomCommandResult<void, Error>) => void;
    const pending = new Promise<AtomCommandResult<void, Error>>((resolve) => {
      finishConnection = resolve;
    });
    mocks.connectSshEnvironment.mockImplementationOnce(() => pending);
    await userEvent.fill(page.getByPlaceholder("Search hosts or type devbox"), "devbox");
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: "Add environment" }),
    );
    await userEvent.keyboard("{Escape}");
    await expectDefaultModeAfterReopen();
    finishConnection(AsyncResult.failure(Cause.fail(new Error("dismissed SSH attempt"))));
    await expect
      .element(page.getByRole("dialog").getByRole("button", { name: "Add environment" }))
      .toBeEnabled();
    await expect.element(page.getByText(/dismissed SSH attempt/)).not.toBeInTheDocument();
  });
});

describe("guided pairing from a linked thread", () => {
  it("names the other Mac and submits one code with the prefilled host", async () => {
    using _bridge = setup();
    const pairing = Promise.withResolvers<AtomCommandResult<EnvironmentId, Error>>();
    mocks.connectPairing.mockReturnValueOnce(pairing.promise);
    await using _screen = await render(<Owner prefill={otherMac} />);
    const dialog = page.getByRole("dialog", { name: "Use MacBook Pro from this Mac" });
    await expect.element(dialog.getByText(/MacBook Pro \(your other Mac\)/)).toBeVisible();
    await expect.element(dialog.getByText("Standard", { exact: true })).toBeVisible();
    await expect.element(dialog.getByText(/with Full access/)).toBeVisible();
    await expect.element(remoteCard()).not.toBeInTheDocument();
    await expect.element(dialog.getByRole("textbox", { name: "Host" })).not.toBeInTheDocument();

    const codeField = dialog.getByRole("textbox", { name: "Pairing code" });
    await userEvent.fill(codeField, "EXAMPLE");
    await userEvent.click(dialog.getByRole("button", { name: "Connect", exact: true }));
    await expect.element(dialog.getByRole("button", { name: "Connecting…" })).toBeDisabled();
    expect(mocks.connectPairing).toHaveBeenLastCalledWith({
      host: otherMac.host,
      pairingCode: "EXAMPLE",
      expectedEnvironmentId: otherMac.environmentId,
    });
    await act(() => pairing.resolve(AsyncResult.success(otherMac.environmentId)));
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("accepts a full pairing link in the code field", async () => {
    using _bridge = setup();
    mocks.connectPairing.mockResolvedValueOnce(AsyncResult.success(otherMac.environmentId));
    await using _screen = await render(
      <Owner prefill={{ ...otherMac, reason: "other", host: null }} />,
    );
    const dialog = page.getByRole("dialog");
    await userEvent.fill(
      dialog.getByRole("textbox", { name: "Pairing code" }),
      "https://other-mac.example.test/#token=EXAMPLE",
    );
    await expect
      .element(dialog.getByRole("textbox", { name: "Host" }))
      .toHaveValue("https://other-mac.example.test");
    await userEvent.click(dialog.getByRole("button", { name: "Connect", exact: true }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(mocks.connectPairing).toHaveBeenLastCalledWith({
      host: "https://other-mac.example.test",
      pairingCode: "EXAMPLE",
      expectedEnvironmentId: otherMac.environmentId,
    });
  });

  it("shows connection details on request and omits the Full access hint for other reasons", async () => {
    using _bridge = setup();
    await using _screen = await render(
      <Owner prefill={{ ...otherMac, reason: "client_access" }} />,
    );
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText(/with Full access/)).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Connection details" }));
    await expect.element(dialog.getByRole("textbox", { name: "Host" })).toHaveValue(otherMac.host);
    await expect.element(remoteCard()).toBeVisible();
    await expect.element(sshCard()).toBeVisible();
  });
});
