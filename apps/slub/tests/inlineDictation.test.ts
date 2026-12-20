import { expect, it } from "vite-plus/test";
import { InlineDictation } from "../inlineDictation";

const draft = (text: string, start = text.length, end = start) => ({
  text,
  selection: { start, end },
});

it("replaces the initial selection once, follows speech and leaves both neighboring edits alone", () => {
  const live = new InlineDictation(draft("say OLD now", 4, 7));
  expect(live.update(draft("say OLD now", 4, 7), "hello")).toEqual(draft("say hello now", 9));
  const manual = draft("please say hello, later", 17);
  const next = live.update(manual, "Hello folks");
  expect(next).toEqual(draft("please say Hello, folks later", 23));
  expect(live.dictatedText).toBe("Hello, folks");
});

it("keeps punctuation and corrections when partial words, a rollback and a final revision disagree", () => {
  const live = new InlineDictation(draft(""));
  live.update(draft(""), "send form lond");
  const first = live.update(draft("send from lond,"), "send form London to Paris");
  expect(first).toEqual(draft("send from London, to Paris"));
  const shorter = live.update(first, "send form London");
  const final = live.update(shorter, "Send form London. To Paris!");
  expect(final).toEqual(draft("Send from London, To Paris!"));
  expect(live.update(final, "Send form London. To Paris!")).toEqual(final);
});

it("keeps a range selected away from the moving end and never resurrects deleted speech", () => {
  const live = new InlineDictation(draft(""));
  live.update(draft(""), "meet at five tomorrow");
  const edited = draft("meet tomorrow", 5, 13);
  const final = live.update(edited, "Meet at five tomorrow please.");
  expect(final).toEqual(draft("Meet tomorrow please.", 5, 13));
  expect(live.update(draft(""), "Meet at five tomorrow please. Call.").text).toBe("Call.");
});

it("retains arbitrary typed changes between interim updates, including an inserted line", () => {
  const live = new InlineDictation(draft("📌 "));
  live.update(draft("📌 "), "red green blue");
  const edited = draft("📌 RED!\ngreen 🪴 blue?", 7);
  const next = live.update(edited, "red green blue and yellow");
  expect(next).toEqual(draft("📌 RED!\ngreen 🪴 blue? and yellow", 7));
  expect(live.correction()).toEqual({
    before: "red green blue and yellow",
    after: next.text.slice(3),
  });
});

it("tracks a large paste before the dictated span without learning any of it", () => {
  const live = new InlineDictation(draft("lead  tail", 5));
  const first = live.update(draft("lead  tail", 5), "hello");
  const prefix = "pasted ".repeat(400);
  const changed = live.update(draft(prefix + first.text, 2), "hello world");
  expect(changed.text === prefix + "lead hello world tail").toBe(true);
  expect(live.dictatedText).toBe("hello world");
  expect(live.correction()).toBeNull();
});

it("anchors a manual edit after the recognizer inserts words and much more speech arrives", () => {
  const live = new InlineDictation(draft(""));
  live.update(draft(""), "a small room");
  const tail = " more".repeat(400);
  const result = live.update(draft("a small room!"), "a very small room" + tail);
  expect(result.text.slice(0, 23)).toBe("a very small room! more");
  expect(result.text).toHaveLength("a very small room!".length + tail.length);
});

it("keeps prefix and suffix outside learning and abstains after a machine-only revision", () => {
  const live = new InlineDictation(draft("private  tail", 8));
  const partial = live.update(draft("private  tail", 8), "wold");
  expect(live.update(partial, "world")).toEqual(draft("private world tail", 13));
  expect(live.correction()).toBeNull();
  live.update(draft("changed word tail", 12), "world again");
  expect(live.correction()).toEqual({ before: "world again", after: "word again" });
});
