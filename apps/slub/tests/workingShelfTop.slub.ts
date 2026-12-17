import { describe, expect, it } from "vite-plus/test";
import { createSidebarSortingStrategy } from "../../web/src/components/Sidebar.drag";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "../../web/src/components/Sidebar.logic";
import { isWorkingShelfBlock, stickWorkingShelf, visibleRowKeys } from "../mobile/workingShelf";

const thread = (key: string, section: SidebarSection): SidebarListItem => ({
  kind: "thread",
  key,
  section,
});
const marker = (name: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker: name });

// The order the sidebar now renders: Working leads, above Pinned.
const items: SidebarListItem[] = [
  marker("working-header"),
  thread("w1", "working"),
  thread("w2", "working"),
  marker("pinned-header"),
  thread("p1", "pinned"),
  marker("pinned-divider"),
  marker("active-placeholder"),
  thread("a1", "active"),
  thread("a2", "active"),
  thread("a3", "active"),
  marker("settled-header"),
  marker("settled-placeholder"),
];

describe("Working shelf at the top of the sidebar", () => {
  it("keeps Working rows out of the pinned and active orders when dragging", () => {
    expect(resolveSidebarDropTarget(items, "a3", "a1")).toEqual({
      section: "active",
      pinnedOrder: ["p1"],
      activeOrder: ["a3", "a1", "a2"],
    });
    expect(resolveSidebarDropTarget(items, "a2", "p1")).toEqual({
      section: "pinned",
      pinnedOrder: ["a2", "p1"],
      activeOrder: ["a1", "a3"],
    });
    // Working accepts no drops, from either side of it.
    expect(resolveSidebarDropTarget(items, "a1", "w2")).toBeNull();
    expect(resolveSidebarDropTarget(items, "p1", "w1")).toBeNull();
  });

  it("previews a drag below the stuck shelf and leaves the shelf in place", () => {
    const preview = (list: SidebarListItem[]) => {
      let top = 0;
      const rects = list.map((item) => {
        const height =
          item.kind === "thread"
            ? 82
            : item.marker === "pinned-header" ||
                item.marker === "pinned-divider" ||
                item.marker.endsWith("placeholder")
              ? 0
              : 32;
        const rect = { top, height, bottom: top + height, left: 0, right: 260, width: 260 };
        top += height + 1;
        return rect;
      });
      const strategy = createSidebarSortingStrategy({
        items: list,
        settledOrder: [],
        settledExpanded: true,
      });
      const indexOf = (id: string) => list.findIndex((item) => sidebarListItemId(item) === id);
      const args = {
        activeIndex: indexOf("a3"),
        overIndex: indexOf("a1"),
        activeNodeRect: rects[indexOf("a3")]!,
        rects,
        index: 0,
      } satisfies Parameters<ReturnType<typeof createSidebarSortingStrategy>>[0];
      return (id: string) => strategy({ ...args, index: indexOf(id) })?.y;
    };
    const withShelf = preview(items);
    const withoutShelf = preview(
      items.filter((item) =>
        item.kind === "thread" ? item.section !== "working" : item.marker !== "working-header",
      ),
    );
    for (const id of [sidebarMarkerId("working-header"), "w1", "w2"]) expect(withShelf(id)).toBe(0);
    // The rows below move exactly as they would with no Working shelf above them.
    expect(withShelf("a1")).toBeGreaterThan(0);
    for (const id of ["p1", "a1", "a2", "a3"]) expect(withShelf(id)).toBe(withoutShelf(id));
  });
});

describe("iPhone Working shelf", () => {
  type Item =
    | { type: "v2-working-shelf"; key: string }
    | { type: "v2-thread"; key: string; showTrailingDivider: boolean }
    | { type: "v2-pending"; key: string }
    | { type: "v2-settled-shelf"; key: string };
  const row = (key: string, showTrailingDivider = true): Item => ({
    type: "v2-thread",
    key,
    showTrailingDivider,
  });
  // The builder's order: Working first, then queued tasks, active rows and the bottom shelves.
  const items: Item[] = [
    { type: "v2-working-shelf", key: "v2-working-shelf" },
    row("w1"),
    row("w2"),
    { type: "v2-pending", key: "queued" },
    row("a1"),
    { type: "v2-settled-shelf", key: "v2-settled-shelf" },
    row("s1", false),
  ];
  // Layout rows exclude headers and queued tasks: a1, w1, w2, s1.
  const layout = {
    items: { length: 4 },
    workingShelfHeaderIndex: 1,
    snoozedShelfHeaderIndex: null,
    settledShelfHeaderIndex: 3,
  };

  it("sticks the Working header and its rows as one cell at the top", () => {
    const { data, stickyHeaderIndices } = stickWorkingShelf(items, layout);
    expect(stickyHeaderIndices).toEqual([0]);
    const block = data[0]!;
    if (!isWorkingShelfBlock(block)) throw new Error("Working shelf is not first");
    expect(block.rows.map((item) => item.key)).toEqual(["w1", "w2"]);
    // The shelf's last row draws no divider into the list scrolling under it.
    expect(block.rows.at(-1)).toMatchObject({ showTrailingDivider: false });
    expect(data.slice(1).map((item) => item.key)).toEqual([
      "queued",
      "a1",
      "v2-settled-shelf",
      "s1",
    ]);
    // Swipe actions stay live on the stuck rows wherever the list is scrolled.
    expect(visibleRowKeys(data, 3, 5)).toEqual(["w1", "w2", "v2-settled-shelf", "s1"]);
  });

  it("leaves the list alone with no Working threads, and keeps a collapsed shelf's header", () => {
    const idle = items.slice(3);
    const none = { ...layout, workingShelfHeaderIndex: null, settledShelfHeaderIndex: 1 };
    expect(stickWorkingShelf(idle, none)).toEqual({ data: idle, stickyHeaderIndices: undefined });
    const collapsed = [items[0]!, ...items.slice(3)];
    const { data } = stickWorkingShelf(collapsed, { ...layout, settledShelfHeaderIndex: 1 });
    expect(data[0]).toMatchObject({ type: "v2-working-block", rows: [] });
    expect(data.slice(1).map((item) => item.key)).toEqual([
      "queued",
      "a1",
      "v2-settled-shelf",
      "s1",
    ]);
  });
});
