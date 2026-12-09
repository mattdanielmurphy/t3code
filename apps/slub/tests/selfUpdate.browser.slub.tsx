import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../web/test/render";
import { ToastProvider } from "../../web/src/components/ui/toast";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { announceNewThread } from "../newThreadSignal";
import { useSelfUpdate, useSelfUpdatePoll } from "../useSelfUpdate";

const { environmentId, confirm, runAtomCommand } = vi.hoisted(() => ({
  environmentId: "self-update-test",
  confirm: vi.fn(async () => false),
  runAtomCommand: vi.fn(async () => ({
    _tag: "Success",
    value: { state: "waiting", logPath: "", installQueued: false },
  })),
}));

type Thread = Pick<OrchestrationV2ThreadShell, "status" | "activityRunStatus">;
const threads = Atom.make<readonly Thread[]>([]);
const shellStatus = Atom.make<"synchronizing" | "live">("synchronizing");

vi.mock("~/env", () => ({ isElectron: true }));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => ({ dialogs: { confirm } }) }));
vi.mock("~/state/environments", () => ({ usePrimaryEnvironmentId: () => environmentId }));
vi.mock("~/state/server", () => ({
  serverEnvironment: { slubSelfUpdateStatus: "status", slubSelfUpdateInstall: "install" },
}));
vi.mock("~/state/shell", () => ({ environmentShell: { statusAtom: () => shellStatus } }));
vi.mock("~/state/threads", () => ({
  environmentThreadShells: { environmentThreadsAtom: () => threads },
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand }));

function UpdateControls() {
  useSelfUpdatePoll();
  const update = useSelfUpdate();
  return update.presentation && <button onClick={update.install}>Update from sidebar</button>;
}

it("dismisses the idle restart offer when work starts and confirms a manual restart", async () => {
  await using screen = await render(
    <ToastProvider>
      <UpdateControls />
    </ToastProvider>,
  );
  const sidebar = screen.getByRole("button", { name: "Update from sidebar" });
  await expect.element(sidebar).toBeVisible();
  const restart = page.getByRole("button", { name: "Restart now" });
  await act(announceNewThread);
  await expect.element(restart).not.toBeInTheDocument();

  await act(() => appAtomRegistry.set(shellStatus, "live"));
  for (const status of ["queued", "waiting"] as const) {
    await act(() => {
      appAtomRegistry.set(threads, [{ status }]);
      announceNewThread();
    });
    await expect.element(restart).not.toBeInTheDocument();
  }

  await act(() => appAtomRegistry.set(threads, []));
  await act(announceNewThread);
  await expect.element(restart).toBeVisible();

  // The presented run can differ from the thread's current activity run.
  await act(() =>
    appAtomRegistry.set(threads, [{ status: "completed", activityRunStatus: "running" }]),
  );
  await expect.element(restart).not.toBeInTheDocument();

  await sidebar.click();
  expect(confirm).toHaveBeenCalledOnce();
  expect(runAtomCommand).not.toHaveBeenCalledWith(appAtomRegistry, "install", expect.anything());
});
