import { expect, it } from "vite-plus/test";
import {
  dispatchSendPlan,
  planSend,
  projectTagQuery,
  projectTagSource,
  searchTagProjects,
  stripProjectTags,
} from "../projectTags";
import type { ModelSelection } from "@t3tools/contracts";
import { continueProjectTag, retargetProjectTag } from "../projectTagEditing";

const selection = { instanceId: "provider", model: "test-model" } as ModelSelection;
const tag = (blockId: string, projectId = "music") =>
  projectTagSource({ blockId, projectId, name: projectId });
const plan = (text: string) =>
  planSend({ text, projectId: "home", modelSelection: selection, thinkingLevel: "high" });

it("leaves ordinary messages, headings, issue references and unselected tags unchanged", () => {
  for (const text of ["plain\nmessage", "# Heading\n#123\n#music later", "⟦slub-project:broken⟧"]) {
    expect(plan(text)).toEqual([
      {
        id: "current",
        text,
        projectId: "home",
        target: "current",
        modelSelection: selection,
        thinkingLevel: "high",
      },
    ]);
  }
});

it("routes only the tagged line between existing lines, with the rest as context", () => {
  const components = plan(`before\n${tag("one")}fix audio\nafter`);
  expect(components).toHaveLength(2);
  expect(components[0]?.text).toBe(
    "before\n[Sent to music, not for you]\nfix audio\n[/Sent]\nafter",
  );
  expect(components[1]).toMatchObject({
    target: "new",
    projectId: "music",
    thinkingLevel: "high",
    modelSelection: selection,
    text: "fix audio\n\n[Context from the rest of the message]\nbefore\nafter",
  });
});

it("groups extended lines but keeps separate blocks in the same project separate", () => {
  const components = plan(`${tag("one")}first\n${tag("one")}second\n\n${tag("two")}third`);
  expect(components).toHaveLength(3);
  expect(components[1]?.text).toMatch(/^first\nsecond\n\n\[Context/);
  expect(components[2]?.text).toMatch(/^third\n\n\[Context/);
  expect(components[0]?.text).not.toContain("slub-project");
});

it("opens only for a letter after a hash at a word start", () => {
  for (const text of ["#123", "# Heading", "word#music", "##title", "#"])
    expect(projectTagQuery(text)).toBeNull();
  for (const text of ["#m", "hello #mu", "line\n#音楽"])
    expect(projectTagQuery(text)).not.toBeNull();
});

it("ranks exact and prefix matches and tolerates abbreviations and typos", () => {
  const projects = ["Music Connect", "Music", "Photo Studio"].map((title) => ({
    title,
    lastUsed: "2026-01-01",
  }));
  expect(searchTagProjects(projects, "music")[0]?.title).toBe("Music");
  expect(searchTagProjects(projects, "mc").map((p) => p.title)).toContain("Music Connect");
  expect(searchTagProjects(projects, "muisc").map((p) => p.title)).toContain("Music");
});

it("dispatches edited targets and preserves successful receipts when a route fails", async () => {
  const components = plan(`${tag("one")}first\n${tag("two", "photos")}second`);
  const edited = components.map((component) =>
    component.id === "current" ? component : { ...component, target: { threadId: "existing" } },
  );
  const receipts = new Set<string>();
  const sent: string[] = [];
  await expect(
    dispatchSendPlan(
      edited,
      async (component) => {
        if (sent.length === 2) throw new Error("offline");
        sent.push(component.id);
      },
      receipts,
    ),
  ).rejects.toThrow("offline");
  await dispatchSendPlan(
    edited,
    async (component) => {
      sent.push(component.id);
    },
    receipts,
  );
  expect(sent).toEqual(edited.map((component) => component.id));
});

it("strips chips from text used for titles", () => {
  expect(stripProjectTags(`${tag("one")}fix audio\n#123`)).toBe("fix audio\n#123");
});

it("continues the phone's tagged block, retargets every line, and exits on an empty line", () => {
  const first = `${tag("one")}first line`;
  const nextLine = `${first}\n`;
  const continued = continueProjectTag(first, nextLine, {
    start: nextLine.length,
    end: nextLine.length,
  })!;
  const second = `${continued.value}second line`;
  const blankLine = continueProjectTag(second, `${second}\n`, {
    start: second.length + 1,
    end: second.length + 1,
  })!;
  const exited = continueProjectTag(blankLine.value, `${blankLine.value}\n`, {
    start: blankLine.value.length + 1,
    end: blankLine.value.length + 1,
  })!;
  expect(exited.value).toBe(`${second}\n`);

  const retargeted = retargetProjectTag(`${exited.value}back in this thread`, "one", {
    projectId: "photos",
    name: "Photo Studio",
  });
  expect(plan(retargeted)[1]).toMatchObject({
    projectId: "photos",
    text: "first line\nsecond line\n\n[Context from the rest of the message]\nback in this thread",
  });
  expect(continueProjectTag("before", "before\n", { start: 7, end: 7 })).toBeNull();
});
