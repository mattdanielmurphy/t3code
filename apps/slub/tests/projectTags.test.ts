import { expect, it } from "vite-plus/test";
import {
  dispatchSendPlan,
  planSend,
  projectTagQuery,
  projectTagSource,
  projectTagTokens,
  searchMultiwordTagProjects,
  searchTagProjects,
  splitTagBlock,
  stripProjectTags,
  withContext,
} from "../projectTags";
import {
  carryIntoSendPlan,
  clearCarriedContext,
  readCarriedContext,
  resetCarriedContextForTests,
  setCarriedContext,
  toggleCarriedContext,
} from "../carriedContext";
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
    text: withContext("fix audio", "before\nafter"),
  });
});

it("groups extended lines but keeps separate blocks in the same project separate", () => {
  const components = plan(`${tag("one")}first\n${tag("one")}second\n\n${tag("two")}third`);
  expect(components).toHaveLength(3);
  expect(components[1]?.text).toMatch(/^first\nsecond\n\n---\n\n\*\*Background only/);
  expect(components[2]?.text).toMatch(/^third\n\n---\n\n\*\*Background only/);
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

it("includes spaces only while completing a project name", () => {
  const projects = ["Slub", "Slub-Code", "Slub Code Tools"].map((title) => ({
    title,
    lastUsed: "2026-01-01",
  }));
  expect(projectTagQuery("please #Slub Code", true)).toEqual({ query: "Slub Code", length: 10 });
  expect(projectTagQuery("# Slub Code", true)).toBeNull();
  expect(projectTagQuery("#Slub Code")).toBeNull();
  expect(searchMultiwordTagProjects(projects, "Slub ").map(({ title }) => title)).toEqual([
    "Slub-Code",
    "Slub Code Tools",
  ]);
  expect(searchMultiwordTagProjects(projects, "Slub Code today")).toEqual([]);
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
    text: withContext("first line\nsecond line", "back in this thread"),
  });
  expect(continueProjectTag("before", "before\n", { start: 7, end: 7 })).toBeNull();
});

it("splits a draft around the pressed block the way a send would route it", () => {
  const draft = `before\n\n${tag("one")}fix audio\n${tag("one")}and levels\n\nafter`;
  const split = splitTagBlock(draft, 1)!;
  expect(split.tag).toMatchObject({ blockId: "one", projectId: "music" });
  // The new draft and its context match what Send would have routed.
  expect(withContext(split.block, split.context)).toBe(plan(draft)[1]?.text);
  expect(split.block).toBe("fix audio\nand levels");
  expect(split.context).toBe("before\n\n\nafter");
  // Moving leaves nothing of the block behind, and no doubled gap where it was.
  expect(split.without).toBe("before\n\nafter");
  expect(stripProjectTags(split.kept)).toBe(stripProjectTags(draft));
  expect(splitTagBlock(draft, 2)).toBeNull();
  expect(splitTagBlock(draft, -1)).toBeNull();
  expect(splitTagBlock("no tags here", 0)).toBeNull();
});

it("takes only the pressed block when the same block was pasted twice", () => {
  const draft = `${tag("one")}first\nbetween\n${tag("one")}second\n${tag("two")}third`;
  expect(splitTagBlock(draft, 1)).toMatchObject({
    block: "second",
    context: "first\nbetween\nthird",
    without: `${tag("one")}first\nbetween\n${tag("two")}third`,
  });
  expect(splitTagBlock(draft, 0)?.without).toBe(`between\n${tag("one")}second\n${tag("two")}third`);
  expect(splitTagBlock(`${tag("one")}only`, 0)).toMatchObject({ context: "", without: "" });
});

it("marks a kept copy as sent without routing it a second time", () => {
  const draft = `hello\n${tag("one")}fix audio\n${tag("one")}and levels\n${tag("two", "photos")}crop`;
  const kept = splitTagBlock(draft, 0)!.kept;
  expect(projectTagTokens(kept).map((token) => token.tag.opened)).toEqual([true, true, undefined]);
  const components = plan(kept);
  // Only the block that was not opened still starts a thread; both are marked for this one.
  expect(components.map((component) => component.projectId)).toEqual(["home", "photos"]);
  expect(components[0]?.text).toBe(
    "hello\n[Sent to music, not for you]\nfix audio\nand levels\n[/Sent]\n" +
      "[Sent to photos, not for you]\ncrop\n[/Sent]",
  );
  const onlyKept = plan(splitTagBlock(`${tag("one")}fix audio`, 0)!.kept);
  expect(onlyKept).toHaveLength(1);
  expect(onlyKept[0]).toMatchObject({
    target: "current",
    text: "[Sent to music, not for you]\nfix audio\n[/Sent]",
  });
});

it("carries context to one draft, sends it once with the draft's own part, and lets it go", () => {
  resetCarriedContextForTests();
  setCarriedContext("draft-a", "before\nafter");
  setCarriedContext("draft-b", "other");
  expect(readCarriedContext("draft-a")).toEqual({ text: "before\nafter", expanded: false });
  toggleCarriedContext("draft-a");
  expect(readCarriedContext("draft-a")?.expanded).toBe(true);

  const components = plan(`mine\n${tag("one")}theirs`);
  const carried = carryIntoSendPlan(components, readCarriedContext("draft-a"));
  expect(carried[0]?.text).toBe(withContext(components[0]?.text ?? "", "before\nafter"));
  expect(carried[1]).toBe(components[1]);
  expect(carryIntoSendPlan(components, null)).toEqual(components);
  expect(carryIntoSendPlan([{ text: "" }], readCarriedContext("draft-b"))[0]?.text).toBe(
    withContext("", "other").trimStart(),
  );

  // Opening another block forgets what was carried to drafts that are gone.
  setCarriedContext("draft-c", "new", new Set(["draft-b"]));
  expect(readCarriedContext("draft-a")).toBeNull();
  expect(readCarriedContext("draft-b")?.text).toBe("other");
  clearCarriedContext("draft-c");
  expect(readCarriedContext("draft-c")).toBeNull();
  // Nothing to carry means no banner and no heading on send.
  setCarriedContext("draft-d", "");
  expect(readCarriedContext("draft-d")).toBeNull();
});

it("carries the rest of a message as a labeled quote, never as more of the request", () => {
  expect(
    withContext("Why can Opus do that?", "I don't see the overlay.\n\nYou're stealing my focus."),
  ).toBe(
    "Why can Opus do that?\n\n---\n\n**Background only, not a request:** the rest of the message this was split from.\n\n> I don't see the overlay.\n>\n> You're stealing my focus.",
  );
  expect(withContext("Just this", "")).toBe("Just this");
});

it("shares only the chosen paragraph and leaves unselected inline names literal", () => {
  const chip = projectTagSource({
    blockId: "reply",
    projectId: "music",
    shareThreadId: "audio",
    name: "Audio",
  });
  expect(projectTagQuery("Try this (#aud")).toMatchObject({ query: "aud", share: true });
  expect(plan("Try this (#Audio)")).toHaveLength(1);
  expect(
    plan("Private.\nTry this" + chip + ".\nPrivate too.").map(({ text, target }) => ({
      text,
      target,
    })),
  ).toEqual([
    { target: "current", text: "Private.\nTry this.\nPrivate too." },
    { target: { threadId: "audio" }, text: "Try this." },
  ]);
  expect(plan("Private.\n" + chip)).toHaveLength(1);
});
