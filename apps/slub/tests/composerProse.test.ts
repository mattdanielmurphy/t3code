import { expect, it } from "vite-plus/test";
import { insideCode, proseEdit, spellingFix, spellingWord } from "../composerProse";
import { vocabulary } from "../predictionTable";

it("uses sentence case and missing apostrophes for ordinary prose", () => {
  for (const [line, expected] of [
    ["im", "I'm"],
    ["i", "I"],
    ["So i", "I"],
    ["So i’ll", "I’ll"],
    ["You arent", "aren't"],
    ["hello! thats", "That's"],
    ["here. dont", "Don't"],
    ["what? ive", "I've"],
    ["We cant", "can't"],
    ["im sure youre", "you're"],
    ["I wouldnt", "wouldn't"],
  ] as const)
    expect(proseEdit(line)?.text, line).toBe(expected);
});

it("uses the preceding phrase to distinguish short words from initials", () => {
  for (const line of [
    "one OF",
    "I want a cup OF",
    "It's part OF",
    "The rest OF",
    "Instead OF",
    "I AM",
    "Let US",
    "Fix IT",
    "Should BE",
    "Just AS",
    "Tell ME",
    "simplify T3 Code for ME",
  ]) {
    expect(proseEdit(line)?.text, line).toBe(line.slice(-2).toLowerCase());
  }
  for (const line of [
    "OF",
    "What does OF",
    "her OF",
    "on OF",
    "the US",
    "in IT",
    "at 8 AM",
    "Give API",
    "part of",
    "part Of",
    "git show part OF",
    "a `lot OF",
    "a *lot OF",
  ]) {
    expect(proseEdit(line), line).toBeNull();
  }
  expect(proseEdit("part OF", undefined, 1)).toBeNull();
});

it("allows prose after a price but preserves shell prompts and variables", () => {
  for (const price of ["$73 CAD!", "$1,234.56", "$.99"]) {
    expect(proseEdit(`${price} there's GOT`)).toEqual({ length: 3, text: "got", emphasis: true });
  }
  for (const command of ["$ echo GOT", "  $HOME/bin/test GOT", "$(echo GOT", "${HOME} GOT"]) {
    expect(proseEdit(command)).toBeNull();
  }
});

it("emphasizes MAX and MAXIMUM in prose without rewriting literal or partial input", () => {
  expect(proseEdit("to the MAX")).toEqual({ length: 3, text: "max", emphasis: true });
  expect(proseEdit("its MAXIMUM")).toEqual({ length: 7, text: "maximum", emphasis: true });
  expect(proseEdit("its MAXMIU")).toBeNull();
  expect(proseEdit("its MAXIMUM", undefined, 4)).toBeNull();
  expect(proseEdit("const MAX")).toBeNull();
  expect(proseEdit("see `MAX")).toBeNull();
  expect(spellingFix("max", "mix")).toBeUndefined();
});

it("formats only the newly typed parts of uppercase phrases", () => {
  const typed = (value: string) => proseEdit(value, undefined, value.length);
  expect(typed("Say OR A SENTENCE")).toEqual({ length: 13, text: "or a sentence", emphasis: true });
  expect(typed("AN EXAMPLE")?.text).toBe("An example");
  expect(typed("Use OR AN EXAMPLE")?.text).toBe("or an example");
  expect(proseEdit("Say OR A SENTENCE", undefined, 8)?.text).toBe("sentence");
  expect(proseEdit("Say OR A SENTENCE", undefined, 1)).toBeNull();
  for (const line of [
    "OR",
    "An A",
    "UI OR API",
    "Use OR A HUD",
    "Our US",
    "Use APPLE",
    "MARK it",
    "Some SLACK",
    "[label OR A SENTENCE",
    "He said “OR A SENTENCE",
    "Use **bold OR A SENTENCE",
    "Use _italic OR A SENTENCE",
    "git log OR A SENTENCE",
  ])
    expect(typed(line), line).toBeNull();
  expect(typed("Use **bold** OR A SENTENCE")?.text).toBe("or a sentence");
});

it("recognizes compounds outside the prediction vocabulary while preserving acronyms", () => {
  expect(proseEdit("the CHECKMARK", undefined, 9)).toEqual({
    length: 9,
    text: "checkmark",
    emphasis: true,
  });
  expect(proseEdit("CHECKMARK")?.text).toBe("Checkmark");
  expect(proseEdit("two CHECKMARKS")?.text).toBe("checkmarks");
  for (const word of ["raincoat", "teacup", "jazzing"]) {
    expect(vocabulary.split(" ")).not.toContain(word);
    expect(proseEdit(`the ${word.toUpperCase()}`)).toMatchObject({ text: word, emphasis: true });
  }
  expect(proseEdit("the HDMI")).toBeNull();
  expect(proseEdit("the JSONAPI")).toBeNull();
  expect(proseEdit("the MARK")).toBeNull();
});

it("uses local sentence evidence for words that can also be acronyms", () => {
  for (const [line, text] of [
    ["guess WHO", "who"],
    ["I wonder WHO", "who"],
    ["get some REST", "rest"],
    ["needs more REST", "rest"],
    ["They gave IT", "it"],
    ["please tell US", "us"],
    ["please help US", "us"],
  ] as const) {
    expect(proseEdit(line), line).toMatchObject({ text, emphasis: true });
  }

  for (const line of ["WHO", "The WHO", "REST", "the REST", "Ask IT", "the US", "from US"]) {
    expect(proseEdit(line), line).toBeNull();
  }
  expect(proseEdit("get some REST", undefined, 4, " APIs")).toBeNull();
  expect(proseEdit("get some REST", undefined, 4, " before lunch")?.text).toBe("rest");
  expect(proseEdit("guess WHO", undefined, 2)).toBeNull();
  expect(proseEdit("git show guess WHO")).toBeNull();
});

it("emphasizes names typed in capitals with their own casing", () => {
  const typed = (value: string) => proseEdit(value, undefined, value.length);
  // Matt, 2026-12-18: "I'm clearly talking about Claude Opus, which is not an acronym. It's a name."
  expect(typed("Why can OPUS")).toEqual({ length: 4, text: "Opus", emphasis: true });
  expect(typed("OPUS")).toEqual({ length: 4, text: "Opus", emphasis: true });
  expect(typed("Ask MATT")?.text).toBe("Matt");
  expect(typed("Ask TYLER")?.text).toBe("Tyler");
  expect(typed("In LONDON")?.text).toBe("London");
  expect(typed("Try FABLE")?.text).toBe("Fable");
  expect(typed("IPHONE")?.text).toBe("iPhone");
  expect(typed("Use OR AN IPHONE")?.text).toBe("or an iPhone");
  expect(typed("AN IPHONE")?.text).toBe("An iPhone");
  // Mixed or lower case names are left alone; spelling never changes their letters.
  expect(proseEdit("Ask Opus")).toBeNull();
  expect(spellingWord("Ask opus")).toBe("opus");
  expect(spellingFix("opus", "opes")).toBeUndefined();
  expect(proseEdit("Ask opus", "opes")).toBeNull();
});

it("keeps the Mac's capitals when a fix only changes case", () => {
  // macos is macOS, github GitHub, ios iOS: the same letters, so the Mac's casing stands.
  expect(proseEdit("on macos", "macOS")).toEqual({ length: 5, text: "macOS", emphasis: false });
  expect(proseEdit("push to github", "GitHub")?.text).toBe("GitHub");
  // Also at the start of a sentence, and when the word was typed with a capital there.
  expect(proseEdit("macos", "macOS")?.text).toBe("macOS");
  expect(proseEdit("Done. macos", "macOS")?.text).toBe("macOS");
  expect(proseEdit("Macos", "macOS")?.text).toBe("macOS");
  expect(proseEdit("Iphone", "iPhone")?.text).toBe("iPhone");
  // Literal words take a change of case and nothing else.
  expect(spellingWord("on ios")).toBe("ios");
  expect(proseEdit("on ios", "iOS")?.text).toBe("iOS");
  expect(proseEdit("the aws", "was")).toBeNull();
  expect(proseEdit("He said fucking", "ducking")).toBeNull();
  // Capitals with different letters are never a fix, nor is anything but letters.
  expect(spellingFix("jhon", "John")).toBeUndefined();
  expect(proseEdit("ask jhon", "John")).toBeNull();
  expect(spellingFix("wifi", "Wi-Fi")).toBeUndefined();
  expect(spellingFix("webhook", "web hook")).toBeUndefined();
  // An ordinary fix is unchanged: lowercase, capitalised at the start of a sentence.
  expect(spellingFix("absoltute", "absolute")).toBe("absolute");
  expect(proseEdit("An absoltute", "absolute")?.text).toBe("absolute");
  expect(proseEdit("Absoltute", "absolute")?.text).toBe("Absolute");
});

it("limits spelling to ordinary typed words", () => {
  expect(spellingWord("An absoltute")).toBe("absoltute");
  expect(proseEdit("absoltute", "absolute")?.text).toBe("Absolute");
  for (const line of [
    "git checkout absoltute",
    "/send absoltute",
    "An `absoltute",
    "Try FooBar",
    "API",
    "use foo_bar",
    "Test Slub",
  ]) {
    expect(spellingWord(line), line).toBeNull();
  }
});

it("italicizes ordinary words but leaves initialisms, code and ambiguous forms intact", () => {
  expect(proseEdit("REALLY")).toEqual({ length: 6, text: "Really", emphasis: true });
  expect(proseEdit("I DON’T")?.emphasis).toBe(true);
  expect(proseEdit("This IS")?.emphasis).toBe(true);
  expect(proseEdit("This is SUPER")?.text).toBe("super");
  for (const token of [
    "HDMI",
    "over HDMI",
    "BBQ",
    "ADHD",
    "PTSD",
    "IMO",
    "API",
    "UI",
    "SDK",
    "AI",
    "SQL",
    "NASA",
    "XML",
    "AWS",
    "URL",
    "GPT",
    "VPS",
    "XYZABC",
    "ASCII",
    "ID",
    "HTML",
    "HTTP",
    "CSS",
    "JSON",
    "CLI",
    "MCP",
    "CPU",
    "USB",
    "IOS",
    "were",
    "well",
    "shell",
    "lets",
    "its",
    "ill",
    "id",
  ]) {
    expect(proseEdit("Here " + token), token).toBeNull();
  }
  for (const line of [
    "@dont",
    "foo_bar",
    "/run dont",
    "git checkout REALLY",
    "iPhone",
    "fixture.invalid",
    "fooBar",
    "A `code REALLY",
    "I *NEED",
    "a.ts",
    "https://example.io/dont",
  ]) {
    expect(proseEdit(line), line).toBeNull();
  }
  expect(insideCode("escaped \\`")).toBe(false);
  expect(insideCode("here ``with `")).toBe(true);
  expect(insideCode("here ``with ``` this``")).toBe(false);
});

it("recognizes ordinary emphasis, bracketed asides and proper nouns", () => {
  for (const line of ["should NOT", "maybe SHE", "is SOMEWHAT", "etc [idk why SOMEWHAT"]) {
    expect(proseEdit(line), line).toMatchObject({
      text: line.split(" ").at(-1)!.toLowerCase(),
      emphasis: true,
    });
  }
  for (const [line, result] of [
    ["say i", "I"],
    ["oh jesus", "Jesus"],
    ["Jesus christ", "Christ"],
    ["in edmonton", "Edmonton"],
    ["iphone", "iPhone"],
  ] as const) {
    expect(proseEdit(line)?.text, line).toBe(result);
  }
  for (const text of [
    "API",
    "HDMI",
    "IIRC",
    "IMO",
    "ABC",
    "git show NOT",
    "use `SHE",
    "use [label SOMEWHAT",
    "user@iirc",
    "a.bc",
  ]) {
    expect(proseEdit(text), text).toBeNull();
  }
});

it("uses emoji for laughter in any case, only for whole words typed in prose", () => {
  for (const [word, reaction] of [
    ["lol", "😂"],
    ["lmfao", "🤣"],
  ] as const) {
    for (const line of [word, "how dare you " + word, word.toUpperCase(), "L" + word.slice(1)]) {
      expect(spellingWord(line), line).toBeNull();
      expect(proseEdit(line)?.text, line).toBe(reaction);
      expect(proseEdit(line, undefined, 1), line).toBeNull();
    }
    for (const prefix of ["git show ", "see \`", "@", "https://"]) {
      expect(proseEdit(prefix + word)).toBeNull();
    }
  }
});

it("expands full, newly typed shortcuts before spelling, preserving phrase case", () => {
  for (const [line, result] of [
    ["iirc", "If I recall correctly"],
    ["today imo", "in my opinion"],
    ["So imho", "in my humble opinion"],
    ["well idk", "I don't know"],
    ["Iirc", "If I recall correctly"],
  ] as const) {
    expect(proseEdit(line, "into")?.text, line).toBe(result);
    expect(spellingWord(line)).toBeNull();
    expect(proseEdit(line, undefined, 1)).toBeNull();
  }
});

it("expands the shared catalog without converting any uppercase initialism", async () => {
  const { default: rules } = await import("../proseRules.json");
  for (const [word, phrase] of Object.entries(rules.shortcuts)) {
    expect(proseEdit("And " + word)?.text, word).toBe(phrase);
    expect(proseEdit("And " + word.toUpperCase()), word).toBeNull();
  }
  for (const [word, name] of Object.entries(rules.names)) {
    expect(proseEdit("And " + word)?.text, word).toBe(name);
  }
});
