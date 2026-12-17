import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { AddEnvironmentPrefill } from "../../state/linkedThreadView";

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  addWithCode: vi.fn(),
  state: null as import("../../state/linkedThreadView").LinkedEnvironmentConnectState | null,
}));
vi.mock(import("../../state/environments"), async (load) => ({
  ...(await load()),
  useEnvironment: (() => null) as never,
}));
vi.mock(import("../../state/linkedThreadView"), () => ({
  linkedThreadItemSource: vi.fn() as never,
  useLinkedThreadView: (() => ({ view: null, error: null, retry: vi.fn() })) as never,
  useConnectLinkedEnvironment: (() => mocks) as never,
}));

import { LinkedThreadPane } from "./LinkedThreadPane";

const via = EnvironmentId.make("this-mac");
const remote = EnvironmentId.make("other-mac");
const prefill: AddEnvironmentPrefill = {
  environmentId: remote,
  label: "MacBook Pro",
  host: "http://other-mac.example.test:3773",
  reason: "link_access",
  thisMac: true,
  otherMac: true,
};

function Pane() {
  return (
    <div className="h-64 w-[420px] bg-background text-foreground">
      <LinkedThreadPane
        panelRef={{ environmentId: via, threadId: ThreadId.make("local-thread") }}
        surface={{
          kind: "linked-thread",
          id: "linked-thread:test",
          viaEnvironmentId: via,
          environmentId: remote,
          threadId: ThreadId.make("read-only"),
          label: "MacBook Pro",
          title: "A linked thread",
        }}
        visible
      />
    </div>
  );
}

describe("LinkedThreadPane", () => {
  it("explains why a code from the other Mac is needed and opens setup with its details", async () => {
    mocks.state = { phase: "manual", prefill };
    await using screen = await render(<Pane />);
    await expect
      .element(screen.getByText("You can read threads from MacBook Pro, your other Mac."))
      .toBeVisible();
    await expect.element(screen.getByText(/To reply or approve from this Mac/)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Connect to interact" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(mocks.addWithCode).toHaveBeenCalledWith(prefill);
  });

  it("shows feedback and disables the action while connecting", async () => {
    mocks.state = { phase: "connecting" };
    await using screen = await render(<Pane />);
    await expect.element(screen.getByText("Connecting to MacBook Pro…")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Connect to interact" }))
      .toBeDisabled();
  });
});
