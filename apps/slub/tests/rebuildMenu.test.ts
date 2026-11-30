// @effect-diagnostics nodeBuiltinImport:off -- The launcher is tested with mocked files and processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeEvents from "node:events";
import * as Effect from "effect/Effect";
import { beforeEach, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import { rebuildFromMenu } from "../rebuildMenu";

vi.mock("node:os", () => ({ homedir: () => "/test-home" }));
vi.mock("node:fs", () => ({ existsSync: vi.fn(), readFileSync: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(NodeFS.existsSync).mockReturnValue(true);
  vi.mocked(NodeFS.readFileSync).mockImplementation(() => {
    throw new Error("No owner");
  });
});
function dialog(response = 0) {
  return { showMessageBox: vi.fn(() => Effect.succeed({ response, checkboxChecked: false })) };
}

it.effect("cancel never starts a process", () =>
  Effect.gen(function* () {
    const dialogs = dialog(1);
    yield* rebuildFromMenu(dialogs);
    expect(NodeChildProcess.spawn).not.toHaveBeenCalled();
    expect(dialogs.showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Rebuild and restart Slub Code?",
        buttons: ["Rebuild", "Cancel"],
        cancelId: 1,
      }),
    );
  }),
);

it.effect("reports the missing script path without spawning", () =>
  Effect.gen(function* () {
    vi.mocked(NodeFS.existsSync).mockReturnValue(false);
    const dialogs = dialog();
    yield* rebuildFromMenu(dialogs);
    expect(dialogs.showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
        detail: "/test-home/projects/slub-code/apps/slub/scripts/rebuild.sh",
      }),
    );
    expect(NodeChildProcess.spawn).not.toHaveBeenCalled();
  }),
);

it.effect.each([false, true])(
  "launches detached and unreferences the child (owner marker: %s)",
  (owner) =>
    Effect.gen(function* () {
      if (owner)
        vi.mocked(NodeFS.readFileSync).mockReturnValue(JSON.stringify({ repo: "/owner/checkout" }));
      const child = Object.assign(new NodeEvents.EventEmitter(), { unref: vi.fn() });
      vi.mocked(NodeChildProcess.spawn).mockImplementation(() => {
        queueMicrotask(() => child.emit("spawn"));
        return child as unknown as NodeChildProcess.ChildProcess;
      });
      yield* rebuildFromMenu(dialog());
      expect(NodeChildProcess.spawn).toHaveBeenCalledWith(
        "/bin/zsh",
        [
          `${owner ? "/owner/checkout" : "/test-home/projects/slub-code"}/apps/slub/scripts/rebuild.sh`,
        ],
        { detached: true, stdio: "ignore" },
      );
      expect(child.unref).toHaveBeenCalledOnce();
    }),
);

it.effect("reports a spawn failure instead of an unhandled child error", () =>
  Effect.gen(function* () {
    const child = new NodeEvents.EventEmitter();
    vi.mocked(NodeChildProcess.spawn).mockImplementation(() => {
      queueMicrotask(() => child.emit("error", new Error("spawn failed")));
      return child as unknown as NodeChildProcess.ChildProcess;
    });
    const dialogs = dialog();
    yield* rebuildFromMenu(dialogs);
    expect(dialogs.showMessageBox).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "error",
        message: "Could not start the rebuild",
      }),
    );
  }),
);
