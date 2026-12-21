import { expect, it } from "vite-plus/test";

import {
  projectDisplayName,
  sidebarThreadProjectName,
  withProjectDisplayTitle,
  withProjectDisplayTitles,
} from "../projectDisplayName.ts";

it("shows slugs in title case with known acronyms in capitals", () => {
  expect(projectDisplayName("multi-audio")).toBe("Multi Audio");
  expect(projectDisplayName("muzak")).toBe("Muzak");
  expect(projectDisplayName("slub_code")).toBe("Slub Code");
  expect(projectDisplayName("ai-os")).toBe("AI OS");
  expect(projectDisplayName("slub-hq")).toBe("Slub HQ");
  expect(projectDisplayName("ui-mixer")).toBe("UI Mixer");
  expect(projectDisplayName("midi-ps5-adsr")).toBe("MIDI PS5 ADSR");
});

it("leaves dotted names and names already styled alone", () => {
  for (const name of ["mattmurphy.ca", "Slub Code", "my project", "iOS-app", "", "-"]) {
    expect(projectDisplayName(name)).toBe(name);
  }
});

it("keeps one object per source project and one list per source list", () => {
  const project = { id: "a", title: "ai-os" };
  expect(withProjectDisplayTitle(project)).toEqual({ id: "a", title: "AI OS" });
  expect(withProjectDisplayTitle(project)).toBe(withProjectDisplayTitle(project));
  const projects = [project];
  expect(withProjectDisplayTitles({ projects })?.projects).toBe(
    withProjectDisplayTitles({ projects })?.projects,
  );
  expect(withProjectDisplayTitles(null)).toBeNull();
});

it("keeps the thread's custom project name when grouped checkouts disagree", () => {
  const group = "Mattdanielmurphy/t3code";
  const project = { title: "Slub Code", hasCustomTitle: true };
  expect(sidebarThreadProjectName(project, group)).toBe("Slub Code");
  expect(sidebarThreadProjectName({ title: "t3code" }, group)).toBe(group);
  expect(sidebarThreadProjectName({ ...project, isScratch: true }, "No project")).toBe(
    "No project",
  );
});
