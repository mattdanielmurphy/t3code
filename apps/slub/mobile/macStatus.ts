import type { EnvironmentConnectionPhase, NetworkStatus } from "@t3tools/client-runtime/connection";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";

interface Computer {
  readonly environmentId: string;
  readonly environmentLabel: string;
  readonly isEnabled: boolean;
  readonly connectionState: EnvironmentConnectionPhase;
}

// A relay registration and a cached snapshot can both outlive the desktop process.
// Keep all saved rows manageable, but wait for the host's stream to confirm the session.
export function displayPhase(
  computer: Computer,
  network: NetworkStatus,
  shell: EnvironmentShellStatus,
  checking: boolean,
): EnvironmentConnectionPhase {
  if (!computer.isEnabled) return "available";
  if (network === "offline") return "offline";
  if (computer.connectionState !== "connected") return computer.connectionState;
  return checking || shell !== "live" ? "connecting" : "connected";
}

export function connectionSummary(computers: readonly Computer[], loading: boolean) {
  const count = computers.filter((c) => c.isEnabled && c.connectionState === "connected").length;
  return {
    count: loading ? 0 : count,
    label: loading
      ? "Checking…"
      : computers.length === 0
        ? "None saved"
        : `${count} of ${computers.length} connected`,
  };
}

export function threadNotice(
  computers: readonly Computer[],
  network: NetworkStatus,
  selectedId: string | null,
  hasThreads: boolean,
) {
  if (network === "offline") {
    return {
      title: "Your iPhone is offline",
      detail: "Reconnect to Wi-Fi or cellular data to sync threads.",
    };
  }
  const scope = computers.filter((c) => selectedId === null || c.environmentId === selectedId);
  if (scope.length === 0) {
    return {
      title: "Waiting for your Mac",
      detail:
        "Open Slub Code on your Mac and sign in to the same Slub account to see your threads.",
    };
  }
  const enabled = scope.filter((c) => c.isEnabled);
  if (!enabled.length) {
    return {
      title: "Connections are off",
      detail: "Turn on a computer in Environments to sync threads.",
    };
  }
  const missing = enabled.filter((c) => c.connectionState !== "connected");
  if (!missing.length || (hasThreads && missing.length < enabled.length)) return null;
  if (missing.every((c) => c.connectionState === "unsupported")) {
    return {
      title: "Update required",
      detail: "Check Environments for version details before reconnecting.",
    };
  }
  const host = missing.length === 1 ? missing[0]!.environmentLabel : "your Mac";
  const checking = missing.every((c) => c.connectionState === "connecting");
  return {
    title: checking ? `Connecting to ${host}…` : `Can’t reach ${host}`,
    detail: `Open Slub Code on ${host} and keep it online. Threads will sync automatically.`,
  };
}
