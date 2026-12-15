import { describe, expect, it } from "vite-plus/test";
import { connectionSummary, displayPhase, threadNotice } from "../mobile/macStatus";
import { auditedSource } from "../scripts/stageUpstream";

const mac = {
  environmentId: "a",
  environmentLabel: "Office Mac",
  isEnabled: true,
  connectionState: "connected",
} as const;
const away = { ...mac, connectionState: "reconnecting" } as const;
const other = { ...mac, environmentId: "b", environmentLabel: "Laptop" };

describe("Mac reachability on iPhone", () => {
  it("keeps drafts visible with instructions when two saved computers are unreachable", () => {
    const saved = [away, { ...other, connectionState: "offline" as const }];
    expect(connectionSummary(saved, false)).toEqual({ count: 0, label: "0 of 2 connected" });
    expect(threadNotice(saved, "online", null, false)?.detail).toContain(
      "Open Slub Code on your Mac",
    );
    expect(threadNotice(saved, "online", null, true)?.title).toContain("Can’t reach");
    expect(threadNotice([mac, other], "online", null, false)).toBeNull();
    expect(connectionSummary([mac, other], false).count).toBe(2);
  });

  it("requires both a confirmed stream and an answered probe, even after resume", () => {
    for (const shell of ["cached", "empty", "synchronizing"] as const) {
      expect(displayPhase(mac, "online", shell, false)).toBe("connecting");
    }
    expect(displayPhase(mac, "online", "live", true)).toBe("connecting");
    expect(displayPhase(mac, "online", "live", false)).toBe("connected");
    expect(displayPhase(away, "online", "live", false)).toBe("reconnecting");
    expect(connectionSummary([mac], true).count).toBe(0);
  });

  it("does not blame the Mac when the phone is offline or sync is turned off", () => {
    expect(displayPhase(mac, "offline", "live", false)).toBe("offline");
    expect(threadNotice([mac], "offline", null, false)?.title).toContain("iPhone");
    const disabled = { ...mac, isEnabled: false };
    expect(displayPhase(disabled, "online", "live", false)).toBe("available");
    expect(connectionSummary([disabled], false).count).toBe(0);
    expect(threadNotice([disabled], "online", null, false)?.title).toContain("off");
    expect(threadNotice([], "online", null, false)?.detail).toContain("same Slub account");
  });

  it("identifies the missing Mac even when another one connects with no threads", () => {
    const pair = [away, other];
    expect(connectionSummary(pair, false).label).toBe("1 of 2 connected");
    expect(threadNotice(pair, "online", null, false)?.title).toContain("Office Mac");
    expect(threadNotice(pair, "online", null, true)).toBeNull();
    expect(threadNotice(pair, "online", "a", true)?.title).toContain("Office Mac");
    expect(threadNotice(pair, "online", "b", false)).toBeNull();
  });

  it("places notices outside the empty-list fallback on both native lists", () => {
    const home = auditedSource("apps/mobile/src/features/home/HomeScreen.tsx");
    expect(home).toContain("hasRemoteThreads || props.pendingTasks.length > 0");
    expect(home).toContain("{macNotice ?? <EmptyState");
    expect(home).toMatch(
      /const v2ListHeader =[\s\S]*?\{macNotice\}[\s\S]*?ListHeaderComponent=\{v2ListHeader\}/,
    );
    expect(auditedSource("apps/mobile/src/features/threads/ThreadNavigationSidebar.tsx")).toContain(
      "ListHeaderComponent={macNotice}",
    );
    expect(
      auditedSource("apps/mobile/src/features/settings/SettingsRouteScreen.tsx"),
    ).not.toContain("Object.keys(savedConnectionsById).length");
    expect(auditedSource("apps/mobile/src/state/use-remote-environment-registry.ts")).not.toContain(
      "connectedEnvironmentCount: connectedEnvironments.length",
    );
  });
});
