// Structural types keep this file free of app imports, so the Slub suite can test it directly.
interface ListItem {
  readonly type: string;
  readonly key: string;
}

/** The Working shelf and its rows as one list cell, so the whole shelf can stay stuck to the top. */
export interface WorkingShelfBlock<T extends ListItem> {
  readonly type: "v2-working-block";
  readonly key: "v2-working-block";
  readonly shelf: T;
  readonly rows: ReadonlyArray<T>;
}

interface ShelfLayout {
  readonly items: { readonly length: number };
  readonly workingShelfHeaderIndex: number | null;
  readonly snoozedShelfHeaderIndex: number | null;
  readonly settledShelfHeaderIndex: number | null;
}

/**
 * Groups the leading Working shelf and its visible rows into one sticky cell. The list builder puts
 * Working first; the layout says how many of the rows after its header are Working rows.
 */
export function stickWorkingShelf<T extends ListItem>(
  items: ReadonlyArray<T>,
  layout: ShelfLayout,
): {
  readonly data: ReadonlyArray<T | WorkingShelfBlock<T>>;
  readonly stickyHeaderIndices: number[] | undefined;
} {
  const shelf = items[0];
  const start = layout.workingShelfHeaderIndex;
  if (shelf?.type !== "v2-working-shelf" || start === null) {
    return { data: items, stickyHeaderIndices: undefined };
  }
  const end =
    layout.snoozedShelfHeaderIndex ?? layout.settledShelfHeaderIndex ?? layout.items.length;
  const rows = items
    .slice(1, 1 + Math.max(0, end - start))
    .filter((item) => item.type === "v2-thread");
  const last = rows.at(-1);
  // The last row ends the shelf, so it draws no divider into the rows scrolling below.
  if (last && "showTrailingDivider" in last && last.showTrailingDivider) {
    rows[rows.length - 1] = { ...last, showTrailingDivider: false };
  }
  const block: WorkingShelfBlock<T> = {
    type: "v2-working-block",
    key: "v2-working-block",
    shelf,
    rows,
  };
  return { data: [block, ...items.slice(1 + rows.length)], stickyHeaderIndices: [0] };
}

export function isWorkingShelfBlock<T extends ListItem>(
  item: T | WorkingShelfBlock<T>,
): item is WorkingShelfBlock<T> {
  return item.type === "v2-working-block";
}

export function workingShelfBlocksAreEqual<T extends ListItem>(
  previous: WorkingShelfBlock<T>,
  item: WorkingShelfBlock<T>,
  itemsAreEqual: (previous: T, item: T) => boolean,
) {
  return (
    itemsAreEqual(previous.shelf, item.shelf) &&
    previous.rows.length === item.rows.length &&
    previous.rows.every((row, index) => itemsAreEqual(row, item.rows[index]!))
  );
}

/** Row keys for swipe activation; the stuck shelf's rows are always on screen. */
export function visibleRowKeys<T extends ListItem>(
  data: ReadonlyArray<T | WorkingShelfBlock<T>>,
  start: number,
  end: number,
): string[] {
  const keys = data.slice(start, end).map((row) => row.key);
  const block = data[0];
  return block && isWorkingShelfBlock(block)
    ? [...block.rows.map((row) => row.key), ...keys]
    : keys;
}
