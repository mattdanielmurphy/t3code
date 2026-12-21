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
  expect(next).toEqual(draft("please say hello, folks later", 23));
  expect(live.dictatedText).toBe("hello, folks");
});

it("rechecks the edited sentence even when the recognizer repeats the same words", () => {
  const live = new InlineDictation(draft("Done."));
  expect(live.update(draft("Done."), "This works.")).toEqual(draft("Done. This works."));
  const revised = live.update(draft("Check if This works.", 9), "This works.");
  expect(revised).toEqual(draft("Check if this works.", 9));
  expect(live.correction()).toBeNull();
});

it("uses the edited caret during startup, then keeps the span when the caret moves", () => {
  const live = new InlineDictation(draft("Done."));
  const first = live.update(draft("Try again", 3), ", This.");
  expect(first).toEqual(draft("Try this again", 8));
  expect(live.update(draft(first.text, 0), "This one.")).toEqual(draft("Try this one again", 0));
});

it.each([
  ["I need", "More time", "I need more time"],
  ["If so, ", ", Then go.", "If so, then go."],
  ["He said; ", "And again", "He said; and again"],
  ["Done! ", "This works", "Done! This works"],
  ["New line\n", "This works", "New line\nThis works"],
  ["Ask ", "Matt and I", "Ask Matt and I"],
  ["Try ", "OpenAI or NASA", "Try OpenAI or NASA"],
  ["Try ", "This.method()", "Try This.method()"],
  ["Try ", "That_Value", "Try That_Value"],
  ["Try ", "THE, THING!!!", "Try THE, THING!!!"],
  ["Consider ", "Then, of course, go.", "Consider then, of course, go."],
  ["Go,", "And Then", "Go, and Then"],
  ['He said "Stop."', "Then leave.", 'He said "Stop." Then leave.'],
  ["Use `git`", "With care.", "Use `git` with care."],
  ["Try ", "Then(arg, the, b)", "Try Then(arg, the, b)"],
  ["Try ", "This = the, value", "Try This = the, value"],
  ["Try ", "This... Really?!", "Try this... Really?!"],
])("joins %s with %s", (left, transcript, expected) => {
  expect(new InlineDictation(draft(left)).update(draft(left), transcript).text).toBe(expected);
});

it("avoids English rewrites for other languages and space insertion for unspaced scripts", () => {
  const de = draft("Frischer ");
  expect(new InlineDictation(de, "de-DE").update(de, "More").text).toBe("Frischer More");
  const ja = draft("今日は");
  expect(new InlineDictation(ja, "ja").update(ja, "晴れ").text).toBe("今日は晴れ");
});

it.each([
  ["Meet", " at noon", "In the U.S.", "Meet in the U.S. at noon"],
  ["Is it ", "?", "Working?", "Is it working?"],
  ["Try ", "again", "This...", "Try this... again"],
  ["We ", "now", "Do,", "We do now"],
  ["Use ", "here", "That.", "Use that here"],
  ["Say '", "'", "The, word.", "Say 'The, word.'"],
])("respects the suffix in %s|%s", (left, right, transcript, expected) => {
  const initial = draft(left + right, left.length);
  expect(new InlineDictation(initial).update(initial, transcript).text).toBe(expected);
});

it("removes obvious machine pauses live, keeping intentional punctuation and typing", () => {
  const live = new InlineDictation(draft(""));
  const first = live.update(draft(""), "The, dictation is weird enough, That it works.");
  expect(first.text).toBe("The dictation is weird enough that it works.");
  expect(live.correction()).toBeNull();
  const final = live.update(
    draft("The, dictation is weird enough that it works."),
    "The, dictation is weird enough, That it works. If so, then, leave it.",
  );
  expect(final.text).toBe("The, dictation is weird enough that it works. If so, then leave it.");
});

it("preserves quoted words, code and incomplete literals while cleaning surrounding prose", () => {
  const examples = [
    '"The, word"',
    "'then, leave it'",
    "“The, word”",
    "‘The, word’",
    "`The, word`",
    "```txt\nThe, word\n```",
    '"The, word',
  ];
  for (const literal of examples) {
    const live = new InlineDictation(draft(""));
    expect(live.update(draft(""), "The, example is " + literal).text).toBe(
      "The example is " + literal,
    );
  }
  for (const [left, right] of [
    ['Say "', '"'],
    ["Say ‘", "’"],
    ["`", "`"],
    ["```ts\n", "\n```"],
  ] as const) {
    const initial = draft(left + right, left.length);
    expect(new InlineDictation(initial).update(initial, "The, word.").text).toBe(
      left + "The, word." + right,
    );
  }
});

it("leaves the existing punctuation outside the span on every revision", () => {
  const initial = draft("Add, please", 3);
  const live = new InlineDictation(initial);
  const first = live.update(initial, "This,");
  expect(first).toEqual(draft("Add this, please", 8));
  expect(live.update(first, "This now.")).toEqual(draft("Add this now, please", 12));
  expect(live.dictatedText).toBe("this now");
});

it("keeps punctuation and corrections when partial words, a rollback and a final revision disagree", () => {
  const live = new InlineDictation(draft(""));
  live.update(draft(""), "send form lond");
  const first = live.update(draft("send from lond,"), "send form London to Paris");
  expect(first).toEqual(draft("send from London, to Paris"));
  const shorter = live.update(first, "send form London");
  const final = live.update(shorter, "Send form London. To Paris!");
  expect(final).toEqual(draft("Send from London, to Paris!"));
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

it.each([
  ["We want", "We need more time.", "We want more time."],
  ["We want,", "We need. More time.", "We want, more time."],
  ["We need ", "We need. More time.", "We need more time."],
  ["We need", "We need. More time.", "We need more time."],
  ["We need to", "We need Continue this.", "We need to continue this."],
  ["We need,", "We need. Then go.", "We need, then go."],
  ["We need!", "We need. Then go.", "We need! Then go."],
  ["We need", "We need. Matt here.", "We need Matt here."],
])("uses the edited ending %s for later speech", (manual, transcript, expected) => {
  const live = new InlineDictation(draft(""));
  live.update(draft(""), "We need.");
  const preview = live.update(draft(manual), transcript);
  expect(preview).toEqual(draft(expected));
  expect(live.update(preview, transcript + " Done.")).toEqual(draft(expected + " Done."));
});
