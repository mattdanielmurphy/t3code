import { expect, it } from "vite-plus/test";
import {
  filterCommandPaletteGroups,
  type CommandPaletteActionItem,
} from "../../web/src/components/CommandPalette.logic";

it("lists exact project matches by activity before other matching threads", () => {
  const now = Date.UTC(2026, 11, 8);
  const thread = (
    title: string,
    hoursAgo: number,
    projectTitle = "Muzak",
  ): CommandPaletteActionItem => ({
    kind: "action",
    value: title,
    title,
    icon: null,
    searchTerms: [title],
    threadSearch: { title, projectTitle, activityAt: now - hoursAgo * 3_600_000 },
    run: async () => {},
  });
  const old = thread("Investigate Unexpected Muzak Playback", 15);
  const third = thread("Library sync", 3);
  const latest = thread("Queue fixes", 2);
  const other = thread("Muzak integration", 1, "Other");
  const search = (query: string) =>
    filterCommandPaletteGroups({
      activeGroups: [],
      isInSubmenu: false,
      now,
      projectSearchItems: [],
      query,
      threadSearchItems: [
        {
          ...old,
          threadSearch: {
            ...old.threadSearch!,
            opens: { openedAt: now, score: 10, picks: [{ query: "muzak", at: now }] },
          },
        },
        third,
        { ...latest, secondary: true },
        other,
        thread("Muzak: rethink mixes & playlists", 120),
      ],
    })[0]?.items.map((item) => item.value);

  expect(search("  MUZAK  ")).toEqual([
    latest.value,
    third.value,
    old.value,
    "Muzak: rethink mixes & playlists",
    other.value,
  ]);
  expect(search("muzak playback")).toEqual([old.value]);
});
