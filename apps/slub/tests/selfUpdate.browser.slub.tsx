import "~/index.css";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../web/test/render";
import { ToastProvider } from "../../web/src/components/ui/toast";
import { appAtomRegistry } from "../../web/src/rpc/atomRegistry";
import { beforeNewThread } from "../newThreadSignal";
import { SelfUpdateNewThreadDialog } from "../SelfUpdateNewThreadDialog";
import { UpdateNotice } from "../UpdateNotice";
import { useWebUpdate } from "../useWebUpdate";
import { useSelfUpdate, useSelfUpdatePoll } from "../useSelfUpdate";

const { environmentId, confirm, reload, runAtomCommand } = vi.hoisted(() => ({
  environmentId: "self-update-test",
  confirm: vi.fn(async () => false),
  reload: vi.fn(),
  runAtomCommand: vi.fn(async () => ({
    _tag: "Success",
    value: {
      state: "waiting",
      logPath: "",
      installQueued: false,
      readySince: Math.floor(Date.now() / 1000) - 7200,
    },
  })),
}));

type Thread = Pick<OrchestrationV2ThreadShell, "status" | "activityRunStatus">;
const threads = Atom.make<readonly Thread[]>([]);
const shellStatus = Atom.make<"synchronizing" | "live">("synchronizing");

vi.mock("../useWebUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../useWebUpdate")>()),
  reloadWeb: reload,
}));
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
  useWebUpdate();
  const decide = useSelfUpdatePoll();
  const update = useSelfUpdate();
  return (
    <>
      {update.presentation && <button onClick={update.install}>Update from sidebar</button>}
      <div data-slot="sidebar-footer" style={{ width: 208 }}>
        <UpdateNotice />
      </div>
      <SelfUpdateNewThreadDialog decide={decide} />
    </>
  );
}

it("asks before opening a draft and restarts only on an explicit idle choice", async () => {
  const stamp = { stamp: "first", commit: "one" };
  const fetch = vi.spyOn(window, "fetch").mockImplementation(async () => Response.json(stamp));
  await using screen = await render(
    <ToastProvider>
      <UpdateControls />
    </ToastProvider>,
  );
  const sidebar = screen.getByRole("button", { name: "Update from sidebar" });
  await expect.element(sidebar).toBeVisible();
  const dialog = page.getByRole("alertdialog");
  const notice = screen.getByRole("status");
  await expect.element(notice.getByText("App update ready · 2h 0m")).toBeVisible();
  await expect
    .element(notice.getByText("Waiting to confirm all threads have finished."))
    .toBeVisible();
  await expect.element(notice.getByRole("button", { name: "Restart app" })).not.toBeInTheDocument();
  expect(beforeNewThread()).toBeUndefined();

  await act(() => appAtomRegistry.set(shellStatus, "live"));
  for (const status of ["queued", "waiting"] as const) {
    await act(() => appAtomRegistry.set(threads, [{ status }]));
    expect(beforeNewThread()).toBeUndefined();
  }

  await act(() => appAtomRegistry.set(threads, []));
  const startNewThread = vi.fn();
  const clickNewThread = async () => {
    await act(() => {
      void beforeNewThread()?.then((start) => {
        if (start) startNewThread();
      });
    });
    await expect.element(dialog).toBeVisible();
  };
  await expect.element(notice.getByRole("button", { name: "Restart app" })).toBeVisible();
  await notice.screenshot({ path: "../tmp/update-ready.png" });
  await clickNewThread();
  expect(startNewThread).not.toHaveBeenCalled();
  expect(await beforeNewThread()).toBe(false);
  const startAnyway = dialog.getByRole("button", { name: "Start anyway" });
  await expect.element(startAnyway).toHaveFocus();
  await startAnyway.click();
  expect(startNewThread).toHaveBeenCalledOnce();
  expect(runAtomCommand).not.toHaveBeenCalledWith(appAtomRegistry, "install", expect.anything());

  await clickNewThread();
  // The presented run can differ from the thread's current activity run.
  await act(() =>
    appAtomRegistry.set(threads, [{ status: "completed", activityRunStatus: "running" }]),
  );
  await dialog.getByRole("button", { name: "Restart", exact: true }).click();
  expect(startNewThread).toHaveBeenCalledOnce();
  await sidebar.click();
  expect(confirm).not.toHaveBeenCalled();
  await expect.element(notice.getByText("Waiting for 1 active thread.")).toBeVisible();
  stamp.commit = "two";
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.element(notice.getByRole("button", { name: "Reload interface" })).toBeVisible();
  expect(notice.element().textContent).toContain("Running threads will continue.");
  await notice.getByRole("button", { name: "Reload interface" }).click();
  expect(reload).toHaveBeenCalledOnce();
  await expect.element(notice.getByRole("button", { name: "Restart app" })).not.toBeInTheDocument();
  await notice.screenshot({ path: "../tmp/update-busy.png" });
  document.documentElement.classList.add("dark");
  try {
    await notice.screenshot({ path: "../tmp/update-dark.png" });
  } finally {
    document.documentElement.classList.remove("dark");
  }
  const noticeNode = notice.element();
  expect(noticeNode.scrollWidth).toBeLessThanOrEqual(noticeNode.clientWidth);
  stamp.commit = "one";
  await act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect
    .element(notice.getByRole("button", { name: "Reload interface" }))
    .not.toBeInTheDocument();
  fetch.mockRestore();
  expect(runAtomCommand).not.toHaveBeenCalledWith(appAtomRegistry, "install", expect.anything());

  await act(() => appAtomRegistry.set(threads, []));
  await clickNewThread();
  await dialog.getByRole("button", { name: "Restart", exact: true }).click();
  expect(startNewThread).toHaveBeenCalledOnce();
  expect(runAtomCommand).toHaveBeenCalledWith(appAtomRegistry, "install", {
    environmentId,
    input: { idleOnly: true },
  });
});
