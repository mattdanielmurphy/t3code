import { describe, expect, it } from "vite-plus/test";
import type { RememberedTimelinePosition } from "../../web/src/components/chat/timelineScrollAnchoring";
import { hydrateTimelinePositions, serializeTimelinePositions } from "../timelinePersistence";
import { readSessionSnapshot, routeToRestore, SESSION_MAX_AGE } from "../sessionSnapshot";

function position(): RememberedTimelinePosition {
  return {
    rowId: "message-42",
    offsetWithinRow: 23,
    scrollOffset: 1400,
    atEnd: false,
    disclosures: {
      runs: new Set(),
      workGroups: new Set(["group-1"]),
      attempts: new Set(),
      workGroupState: {
        scrollPositions: new Map([["group-1", { entryId: "entry-2", offset: 14 }]]),
        expandedEntries: new Set(["entry-2"]),
      },
    },
  };
}

describe("session timeline persistence", () => {
  it("round trips anchors and nested disclosure sets and maps", () => {
    const original = new Map([["env:thread", position()]]);
    const restored = new Map<string, RememberedTimelinePosition>();
    hydrateTimelinePositions(serializeTimelinePositions(original), restored);
    expect(restored).toEqual(original);
  });
  it("keeps only the most recently remembered twenty threads", () => {
    const original = new Map(Array.from({ length: 30 }, (_, i) => [String(i), position()]));
    const restored = new Map<string, RememberedTimelinePosition>();
    hydrateTimelinePositions(serializeTimelinePositions(original), restored);
    expect([...restored.keys()]).toEqual([...original.keys()].slice(-20));
  });
  it("ignores corrupt data without losing existing positions", () => {
    const restored = new Map([["existing", position()]]);
    for (const raw of [
      "{",
      "null",
      "{}",
      '[["bad",{}]]',
      '[["bad",{"rowId":"r","offsetWithinRow":0,"scrollOffset":0,"atEnd":false,"disclosures":{}}]]',
    ]) {
      expect(() => hydrateTimelinePositions(raw, restored)).not.toThrow();
    }
    expect([...restored.keys()]).toEqual(["existing"]);
  });
});

const snapshot = {
  route: "/settings/voice?scope=device#input",
  timeline: "[]",
  sidebarScrollTop: 123,
  savedAt: 1000,
};
const storage = (value: unknown) => ({ getItem: () => JSON.stringify(value) });

describe("session snapshot rules", () => {
  it("retains a fresh snapshot and expires at one day", () => {
    expect(readSessionSnapshot(storage(snapshot), 1001)).toEqual(snapshot);
    expect(readSessionSnapshot(storage(snapshot), 1000 + SESSION_MAX_AGE)).toBeNull();
    expect(readSessionSnapshot(storage(snapshot), 999)).toBeNull();
  });
  it("restores the full route only from the bare root", () => {
    expect(routeToRestore("/", snapshot)).toBe(snapshot.route);
    for (const route of ["/threads/other", "/settings", "/?pair=token", "/#link"])
      expect(routeToRestore(route, snapshot)).toBeNull();
    expect(routeToRestore("/", null)).toBeNull();
  });
  it("rejects external or malformed snapshots and inaccessible storage", () => {
    for (const value of [
      null,
      {},
      { ...snapshot, route: "//example.org" },
      { ...snapshot, sidebarScrollTop: -1 },
    ])
      expect(readSessionSnapshot(storage(value), 1001)).toBeNull();
    expect(
      readSessionSnapshot({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBeNull();
    expect(readSessionSnapshot({ getItem: () => "{" })).toBeNull();
  });
});
