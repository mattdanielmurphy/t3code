import { expect, it } from "vite-plus/test";
import * as BootService from "../../server/src/cloud/bootService.ts";

const { bootServiceProgramOf, renderBootServicePlist, slubMacServiceProgram } =
  BootService as typeof BootService & {
    slubMacServiceProgram(executable: string): ReadonlyArray<string> | undefined;
  };
const baseDir = "/Users/matt/.slub";
const render = (program: ReadonlyArray<string>) =>
  renderBootServicePlist(
    {
      program,
      baseDir,
      logPath: `${baseDir}/userdata/logs/boot-service.log`,
      unitPath: "/Users/matt/Library/LaunchAgents/com.t3tools.t3code.service.plist",
    },
    { homeDir: "/Users/matt", environmentPath: "/usr/bin:/bin" },
  );

it("runs the macOS service launcher under the signed Slub Code executable", () => {
  const contents = "/Applications/Slub Code.app/Contents";
  const executable = `${contents}/MacOS/Slub`;
  const program = slubMacServiceProgram(executable);
  if (!program) throw new Error("Expected a launch program for the Slub Code bundle");
  expect(program).toEqual([
    executable,
    `${contents}/Resources/app/apps/server/dist/bin.mjs`,
    "__service-launcher",
  ]);
  const plist = render(program);
  expect(plist).toMatch(
    /<key>AssociatedBundleIdentifiers<\/key>\s*<array><string>ca\.mattmurphy\.slub<\/string><\/array>/,
  );
  expect(plist).toMatch(/<key>ELECTRON_RUN_AS_NODE<\/key>\s*<string>1<\/string>/);
  expect(bootServiceProgramOf(plist)).toBe(executable);
});

it("keeps a standalone CLI launch agent usable without a desktop bundle", () => {
  const executable = `${baseDir}/runtime/versions/0.1.13/t3`;
  expect(slubMacServiceProgram(executable)).toBeUndefined();
  const plist = render([executable, "__service-launcher"]);
  expect(bootServiceProgramOf(plist)).toBe(executable);
  expect(plist).not.toContain("AssociatedBundleIdentifiers");
  expect(plist).not.toContain("ELECTRON_RUN_AS_NODE");
});
