// @effect-diagnostics nodeBuiltinImport:off -- The test checks actual shell output and exit markers.
import * as NodeChildProcess from "node:child_process";
import { expect, it } from "vite-plus/test";
import {
  chatCommandEndMarker,
  chatCommandStartMarker,
  formatChatCommandResult,
  requestsChatCommandOutput,
  wrapChatCommand,
} from "../chatCommandOutput";

it.each([
  ["Try `date` and paste the output here.", true],
  ["Run `date` and provide the output when it finishes.", true],
  ["Run this and let me know what it prints.\n\n```sh\ndate\n```", true],
  ["Run `echo 'paste the output'`.", false],
  ["```sh\necho 'paste the output'\n```\n\nRun the example above.", false],
  ["Try `date` to see the output.", false],
  ["Run `date` but don't paste the output.", false],
])("recognizes output requests in prose (%s)", (text, requested) => {
  expect(requestsChatCommandOutput(text)).toBe(requested);
});

it.each([0, 7])("delimits real shell output and reports exit %s", (exitCode) => {
  const marker = "run-test";
  const command = `printf '%s\\n' 'success'; exit ${exitCode}`;
  const output = NodeChildProcess.execFileSync(
    "/bin/sh",
    ["-c", wrapChatCommand(command, marker)],
    {
      encoding: "utf8",
      env: { SHELL: "/bin/sh", PATH: "/usr/bin:/bin" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  expect(output).toBe(
    `\x1b[H\x1b[2J$ ${command}\n${chatCommandStartMarker(marker)}success\n\n${chatCommandEndMarker(marker)}${exitCode}\x07`,
  );
});

it("scrubs secrets and encloses terminal text in a fence it cannot close", () => {
  const result = formatChatCommandResult(
    "check-config",
    0,
    [
      "\x1b[31mfailed\x1b[0m\r",
      "~~~~",
      "PASSWORD=hunter-two",
      `-----BEGIN ${"PRIVATE KEY"}-----`,
      "opaque-value",
      `-----END ${"PRIVATE KEY"}-----`,
    ].join("\n"),
  );
  expect(result).toContain("\n~~~~~text\n");
  expect(result).toContain("failed\n~~~~\nPASSWORD=[redacted]\n[redacted private key]");
  expect(result).not.toMatch(/hunter-two|opaque-value|\x1b/);
});
