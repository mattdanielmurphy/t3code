// @effect-diagnostics nodeBuiltinImport:off -- Isolated JSONL file fixtures.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createQuotaLogger } from "../quotaLog.ts";

async function fixture() {
  const root = NodePath.join(import.meta.dirname, "../tmp");
  await NodeFSP.mkdir(root, { recursive: true });
  const dir = await NodeFSP.mkdtemp(NodePath.join(root, "quota-log-"));
  return {
    dir,
    async [Symbol.asyncDispose]() {
      await NodeFSP.rename(dir, NodePath.join(NodeOS.homedir(), ".Trash", dir.split("/").at(-1)!));
    },
  };
}

const reading = {
  checkedAt: "2026-12-01T00:00:00.000Z",
  complete: true,
  authLabel: "private account label",
  credentialFingerprint: "private fingerprint",
  windows: [{ id: "seven_day", kind: "weekly" as const, label: "Weekly", usedPercent: 12.3456789 }],
};

describe("quota log", () => {
  it("serializes readings, dedupes per provider and writes only allowed fields", async () => {
    await using data = await fixture();
    const logger = createQuotaLogger(data.dir);
    logger.recordQuotaReading("claude", reading);
    logger.recordQuotaReading("claude", { ...reading, checkedAt: "2026-12-01T00:01:00.000Z" });
    logger.recordQuotaReading("other-instance", reading);
    logger.recordQuotaReading("claude", {
      ...reading,
      complete: false,
      windows: [{ ...reading.windows[0]!, usedPercent: 12.345679 }],
    });
    logger.recordQuotaReading("claude", {
      ...reading,
      windows: [{ ...reading.windows[0]!, resetsAt: "2026-12-08T00:00:00.000Z" }],
    });
    await logger.flush();
    const text = await NodeFSP.readFile(NodePath.join(data.dir, "quota-log.jsonl"), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text).not.toContain("private");
    const lines = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(4);
    expect(lines[0]).toEqual({
      ts: expect.any(String),
      provider: "claude",
      checkedAt: reading.checkedAt,
      complete: true,
      windows: reading.windows,
    });
    expect(new Date(lines[0].ts).toISOString()).toBe(lines[0].ts);
    expect(lines.map((line) => line.provider)).toEqual([
      "claude",
      "other-instance",
      "claude",
      "claude",
    ]);
    expect(lines[2].complete).toBe(false);
    expect(lines[3].windows[0].resetsAt).toBe("2026-12-08T00:00:00.000Z");
  });

  it("ignores window order and metadata changes", async () => {
    await using data = await fixture();
    const logger = createQuotaLogger(data.dir);
    const windows = [...reading.windows, { ...reading.windows[0]!, id: "five_hour" }];
    logger.recordQuotaReading("claude", { ...reading, windows });
    logger.recordQuotaReading("claude", {
      ...reading,
      complete: false,
      windows: windows.toReversed().map((window) => ({ ...window, label: "New label" })),
    });
    await logger.flush();
    expect(
      (await NodeFSP.readFile(NodePath.join(data.dir, "quota-log.jsonl"), "utf8"))
        .trim()
        .split("\n"),
    ).toHaveLength(1);
  });

  it("swallows write errors, reports once, and continues the write queue", async () => {
    await using data = await fixture();
    const target = NodePath.join(data.dir, "state");
    await NodeFSP.writeFile(target, "not a directory");
    let errors = 0;
    const logger = createQuotaLogger(target, () => {
      errors++;
    });
    logger.recordQuotaReading("claude", reading);
    logger.recordQuotaReading("other-instance", reading);
    await logger.flush();
    expect(errors).toBe(1);
    await NodeFSP.rename(target, NodePath.join(data.dir, "old-state"));
    logger.recordQuotaReading("claude", reading);
    await logger.flush();
    expect(
      JSON.parse(await NodeFSP.readFile(NodePath.join(target, "quota-log.jsonl"), "utf8")).provider,
    ).toBe("claude");
  });
});
