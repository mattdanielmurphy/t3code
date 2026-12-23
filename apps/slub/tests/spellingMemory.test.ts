// @effect-diagnostics nodeBuiltinImport:off -- Exercises the profile's spelling file on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { localSentence } from "../localSentence";
import { spellingMemory, USES_TO_LEARN } from "../spellingMemory";
import { techWords } from "../techWords";

const made: string[] = [];
function folder() {
  const path = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "slub-spelling-"));
  made.push(path);
  return path;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const path of made.splice(0)) NodeFS.rmSync(path, { recursive: true, force: true });
});

const tech = new Set(["textarea"]);

it("never changes a word again once it has been put back, across restarts", () => {
  const file = NodePath.join(folder(), "nested", "spelling.json");
  const memory = spellingMemory(file, tech);
  expect(memory.leaves("slubby")).toBe(false);
  memory.putBack("slubby");
  expect(memory.leaves("slubby")).toBe(true);
  // A new process reads the same file.
  expect(spellingMemory(file, tech).leaves("slubby")).toBe(true);
  expect(spellingMemory(file, tech).list()).toEqual({ kept: ["slubby"], learned: [] });
});

it("picks up words another program adds to the file, and keeps them when it writes", () => {
  const file = NodePath.join(folder(), "spelling.json");
  const memory = spellingMemory(file, tech);
  memory.putBack("slubby");
  const theirs = JSON.parse(NodeFS.readFileSync(file, "utf8"));
  theirs.kept.wurd = 1;
  NodeFS.writeFileSync(`${file}.new`, JSON.stringify(theirs));
  NodeFS.renameSync(`${file}.new`, file);
  expect(memory.leaves("wurd")).toBe(true);
  memory.putBack("thingy");
  expect(spellingMemory(file, tech).list().kept).toEqual(["slubby", "thingy", "wurd"]);
  // Damage or loss mid-session forgets nothing already known.
  NodeFS.writeFileSync(file, "{broken");
  expect(memory.leaves("wurd")).toBe(true);
  NodeFS.rmSync(file);
  expect(memory.leaves("wurd")).toBe(true);
});

it("teaches the Mac a word on its third deliberate use, once", () => {
  const file = NodePath.join(folder(), "spelling.json");
  const memory = spellingMemory(file, tech);
  expect(USES_TO_LEARN).toBe(3);
  // The put back is the first use; two more make three.
  memory.putBack("slubby");
  expect(memory.used("slubby")).toBe(false);
  expect(memory.used("slubby")).toBe(true);
  expect(memory.used("slubby")).toBe(false);
  expect(memory.list()).toEqual({ kept: [], learned: ["slubby"] });
  expect(spellingMemory(file, tech).leaves("slubby")).toBe(true);
  // A tech word was never changed, so it takes three finished uses.
  expect(memory.leaves("textarea")).toBe(true);
  expect([memory.used("textarea"), memory.used("textarea"), memory.used("textarea")]).toEqual([
    false,
    false,
    true,
  ]);
});

it("learns nothing from a typo that is fixed again and again", () => {
  const memory = spellingMemory(NodePath.join(folder(), "spelling.json"), tech);
  // "teh" was never put back: finishing other words, or the fixed one, teaches nothing.
  for (let index = 0; index < 5; index++) expect(memory.used("the")).toBe(false);
  for (let index = 0; index < 5; index++) expect(memory.used("teh")).toBe(false);
  expect(memory.leaves("teh")).toBe(false);
  expect(memory.list()).toEqual({ kept: [], learned: [] });
});

it("takes a teaching back for good, and can forget a word entirely", () => {
  const file = NodePath.join(folder(), "spelling.json");
  const memory = spellingMemory(file, tech);
  memory.putBack("slubby");
  memory.used("slubby");
  expect(memory.used("slubby")).toBe(true);
  // Undo: still left alone, never taught again.
  expect(memory.decline("slubby")).toBe(true);
  expect(memory.decline("slubby")).toBe(false);
  expect(memory.leaves("slubby")).toBe(true);
  for (let index = 0; index < 5; index++) expect(memory.used("slubby")).toBe(false);
  expect(spellingMemory(file, tech).list()).toEqual({ kept: ["slubby"], learned: [] });
  // Forgetting lets Slub correct it again.
  expect(memory.forget("slubby")).toBe(false);
  expect(memory.leaves("slubby")).toBe(false);
  memory.putBack("wurd");
  memory.used("wurd");
  memory.used("wurd");
  expect(memory.forget("wurd")).toBe(true);
  expect(memory.list()).toEqual({ kept: [], learned: [] });
});

it("treats a missing, damaged or hostile file as nothing learned", () => {
  const file = NodePath.join(folder(), "spelling.json");
  for (const content of [
    "",
    "not json",
    "[]",
    '{"kept":{"Bad Word":3,"ok":"x","fine":2,"zero":0},"learned":["yes", 4, "NO"],"declined":null}',
  ]) {
    NodeFS.writeFileSync(file, content);
    const memory = spellingMemory(file, tech);
    expect(() => memory.leaves("anything")).not.toThrow();
    if (content.startsWith("{"))
      expect(memory.list()).toEqual({ kept: ["fine"], learned: ["yes"] });
    else expect(memory.list()).toEqual({ kept: [], learned: [] });
  }
  // A home that cannot be written loses only this session's words.
  const blocked = NodePath.join(folder(), "file-not-folder");
  NodeFS.writeFileSync(blocked, "x");
  const memory = spellingMemory(NodePath.join(blocked, "spelling.json"), tech);
  expect(() => memory.putBack("slubby")).not.toThrow();
  expect(memory.leaves("slubby")).toBe(true);
});

it("keeps each profile's words apart and lets only the installed profile teach the Mac", () => {
  const home = folder();
  const app = folder();
  // The installed app: no T3CODE_HOME, so its profile is ~/.slub.
  vi.stubEnv("T3CODE_HOME", "");
  const installed = localSentence(app, home);
  expect(installed.teachesMac).toBe(true);
  expect(installed.remember("putBack", "slubby")).toEqual({});
  expect(installed.remember("used", "slubby")).toEqual({});
  expect(installed.remember("used", "slubby")).toEqual({ learn: "slubby" });
  expect(installed.remember("undo", "slubby")).toEqual({ unlearn: "slubby" });
  expect(NodeFS.existsSync(NodePath.join(home, ".slub", "spelling.json"))).toBe(true);
  installed.stop();

  // A test or source launch has its own home: it starts empty and never touches the Mac.
  const other = folder();
  vi.stubEnv("T3CODE_HOME", other);
  const test = localSentence(app, home);
  expect(test.teachesMac).toBe(false);
  expect(test.remember("putBack", "wurd")).toEqual({});
  expect(test.remember("used", "wurd")).toEqual({});
  expect(test.remember("used", "wurd")).toEqual({});
  expect(JSON.parse(NodeFS.readFileSync(NodePath.join(other, "spelling.json"), "utf8"))).toEqual({
    kept: {},
    learned: ["wurd"],
    declined: [],
  });
  expect(
    JSON.parse(NodeFS.readFileSync(NodePath.join(home, ".slub", "spelling.json"), "utf8")).learned,
  ).toEqual([]);
  // Anything but a plain lowercase word is ignored.
  for (const word of ["Wurd", "a b", "", 3, null, "x".repeat(40)])
    expect(test.remember("putBack", word)).toEqual({});
  test.stop();
});

it("ships a tech word list that leaves real terms alone and real typos to the checker", async () => {
  for (const word of [
    "textarea",
    "worktree",
    "changelog",
    "webhook",
    "navbar",
    "monorepo",
    "oauth",
  ])
    expect(techWords.has(word), word).toBe(true);
  for (const word of ["teh", "recieve", "andd", "adress", "seperate", "macos", "github", "colour"])
    expect(techWords.has(word), word).toBe(false);
  for (const word of techWords) expect(word).toMatch(/^[a-z]{3,24}$/);
  // Without the helper binary there is nothing to ask, and a kept word is never sent to it.
  const home = folder();
  vi.stubEnv("T3CODE_HOME", NodePath.join(home, "profile"));
  const sentences = localSentence(folder(), home);
  await expect(sentences.correct("textarea")).resolves.toBe("");
  await expect(sentences.correct("Not A Word")).resolves.toBe("");
  sentences.stop();
});
