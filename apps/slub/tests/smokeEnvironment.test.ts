// @effect-diagnostics nodeBuiltinImport:off -- Exercise the macOS launch preflight.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { smokeEnvironment } from "../scripts/smokeEnvironment";

vi.mock("node:child_process", { spy: true });

const profile = NodePath.resolve(import.meta.dirname, "../tmp/isolated-smoke-profile");

afterEach(() => {
  vi.unstubAllEnvs();
});

it("isolates the Slub profile without passing a fake Mac home to Electron", () => {
  // A headless test runner may have no login keychain.
  vi.mocked(NodeChildProcess.spawnSync).mockReturnValueOnce({
    status: 0,
    pid: 1,
    signal: null,
    output: [],
    stdout: Buffer.alloc(0),
    stderr: Buffer.alloc(0),
  });
  vi.stubEnv("CFFIXED_USER_HOME", profile);
  const env = smokeEnvironment(profile);
  expect(env.HOME).toBe(process.env.HOME);
  expect(env).not.toHaveProperty("CFFIXED_USER_HOME");
  expect(env.T3CODE_HOME).toBe(profile);
  expect(env.TMPDIR).toBe(NodePath.dirname(profile));
  expect(env.T3CODE_DISABLE_AUTO_UPDATE).toBe("1");
});

// oxlint-disable-next-line t3code/no-global-process-runtime -- This regression uses macOS Security directly.
it.runIf(process.platform === "darwin")(
  "stops before launching Electron when a disposable HOME has no default keychain",
  () => {
    vi.stubEnv("HOME", profile);
    vi.stubEnv("CFFIXED_USER_HOME", profile);
    expect(() => smokeEnvironment(NodePath.join(profile, ".slub"))).toThrow(/default keychain/);
  },
);
