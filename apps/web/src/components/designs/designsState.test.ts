import { describe, expect, it } from "vite-plus/test";

import { filterDesigns } from "./designsState";

const design = (
  title: string,
  kind: "round" | "preview",
  threadTitle: string,
  project: string,
) => ({
  title,
  kind,
  threadTitle,
  project,
});
const designs = [
  design("Home page", "round", "Heron launch", "Slub Site"),
  design("Pricing chart", "preview", "Quarter numbers", "Finance"),
  design("Settings layout", "round", "Prefs cleanup", "Muzak"),
];
const titles = (query: string, filter: "all" | "round" | "preview" = "all") =>
  filterDesigns(designs, { query, filter, projectTitle: (entry) => entry.project }).map(
    (entry) => entry.title,
  );

describe("filterDesigns", () => {
  it("keeps the given order without a search and narrows by kind", () => {
    expect(titles("")).toEqual(["Home page", "Pricing chart", "Settings layout"]);
    expect(titles("", "round")).toEqual(["Home page", "Settings layout"]);
  });

  it("finds a design by its title, thread or project", () => {
    expect(titles("pricing")[0]).toBe("Pricing chart");
    expect(titles("heron")).toEqual(["Home page"]);
    expect(titles("muz")).toEqual(["Settings layout"]);
  });

  it("forgives a typo", () => {
    expect(titles("setings")).toEqual(["Settings layout"]);
    expect(titles("pricng")).toEqual(["Pricing chart"]);
  });
});
