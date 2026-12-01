// @effect-diagnostics nodeBuiltinImport:off -- Append-only local telemetry file boundary.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";

type QuotaReading = {
  readonly checkedAt: string;
  readonly complete?: boolean;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
};

export function createQuotaLogger(stateDir: string, debug: () => void = () => {}) {
  const previous = new Map<string, string>();
  let writes = Promise.resolve();
  let reportedError = false;
  const reportError = () => {
    if (reportedError) return;
    reportedError = true;
    try {
      debug();
    } catch {
      // Logging must never affect provider operation.
    }
  };
  const recordQuotaReading = (providerInstanceId: string, update: QuotaReading) => {
    try {
      const windows = update.windows.map(({ id, kind, label, usedPercent, resetsAt }) => ({
        id,
        kind,
        label,
        usedPercent,
        resetsAt,
      }));
      const signature = JSON.stringify(
        windows
          .map(({ id, usedPercent, resetsAt }) => [id, usedPercent, resetsAt])
          .sort(([left], [right]) => String(left).localeCompare(String(right))),
      );
      if (previous.get(providerInstanceId) === signature) return;
      previous.set(providerInstanceId, signature);
      const line =
        JSON.stringify({
          ts: new Date().toISOString(),
          provider: providerInstanceId,
          checkedAt: update.checkedAt,
          complete: update.complete === true,
          windows,
        }) + "\n";
      writes = writes
        .then(async () => {
          await NodeFSP.mkdir(stateDir, { recursive: true });
          await NodeFSP.appendFile(NodePath.join(stateDir, "quota-log.jsonl"), line, {
            mode: 0o600,
          });
        })
        .catch(() => {
          if (previous.get(providerInstanceId) === signature) previous.delete(providerInstanceId);
          reportError();
        });
    } catch {
      reportError();
    }
  };
  return { recordQuotaReading, flush: () => writes };
}

const loggers = new Map<string, ReturnType<typeof createQuotaLogger>>();

export function recordQuotaReading(
  providerInstanceId: string,
  update: QuotaReading,
  stateDir: string,
  debug: () => void,
): void {
  let logger = loggers.get(stateDir);
  if (!logger) {
    logger = createQuotaLogger(stateDir, debug);
    loggers.set(stateDir, logger);
  }
  logger.recordQuotaReading(providerInstanceId, update);
}
