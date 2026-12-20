import { expect, it } from "vite-plus/test";
import { preservesSpeechIntent } from "../sharedCorrections";
import { proseEdit } from "../composerProse";
import { previewWithoutFillers } from "../appleSpeechLive";
import { removeSpeechFillerWords } from "../../server/src/speech/fillerWords";
import {
  correctDictation,
  forgetDictationCorrection,
  initializeDictationCorrections,
  learnDictationEdit,
} from "../dictationCorrections";

function profile() {
  let raw: string | null = null;
  return {
    getItem: async () => raw,
    setItem: async (_: string, value: string) => {
      raw = value;
    },
  };
}

it("shares reviewed forms without turning typing into spoken instructions", () => {
  expect(proseEdit("Try slubcode")?.text).toBe("Slub Code");
  expect(proseEdit("Try SlubCode")?.text).toBe("Slub Code");
  expect(proseEdit("Try “SlubCode")).toBeNull();
  expect(proseEdit("Try SLUBCODE")).toBeNull();
  expect(proseEdit("Try CodeBase")).toBeNull();
  expect(correctDictation("Slubcode: capital A agent, J-E-V.")).toBe("Slub Code: Agent, Jev.");
  expect(correctDictation("My MacBooks internal microphone?")).toBe(
    "My MacBook’s internal microphone?",
  );
  expect(correctDictation("Use /slubcode or “J-E-V”.")).toBe("Use /slubcode or “J-E-V”.");
  expect(proseEdit("Try slubcode", undefined, 3)).toBeNull();
});

it("confirms twice, isolates profiles and forgets on put-back", async () => {
  const first = profile();
  await initializeDictationCorrections(first);
  const edit = { before: "See Alero in town.", after: "See Aleron in town." };
  learnDictationEdit(edit);
  expect(correctDictation(edit.before)).toBe(edit.before);
  learnDictationEdit(edit);
  expect(correctDictation(edit.before)).toBe(edit.after);
  expect(proseEdit("Use alero")?.text).toBe("Aleron");
  expect(correctDictation("ALERO /alero alero.org “alero”")).toBe("ALERO /alero alero.org “alero”");
  await initializeDictationCorrections(profile());
  expect(await first.getItem()).toEqual(
    JSON.stringify([
      ["Alero", "Aleron"],
      ["Alero", "Aleron"],
    ]),
  );
  expect(correctDictation(edit.before)).toBe(edit.before);
  await initializeDictationCorrections(first);
  expect(correctDictation(edit.before)).toBe(edit.after);
  forgetDictationCorrection("alero");
  await initializeDictationCorrections(first);
  expect(correctDictation(edit.before)).toBe(edit.before);
});

it("rejects negations, uncertainty, paths, quotes, numbers and rewrites", async () => {
  const store = profile();
  await initializeDictationCorrections(store);
  for (const [before, after] of [
    ["can", "cant"],
    ["don't", "dont"],
    ["not", "now"],
    ["think", "thing"],
    ["might", "night"],
    ["no", "go"],
    ["“Alero”", "“Aleron”"],
    ["Alero.exe", "Aleron.exe"],
    ["/Alero", "/Aleron"],
    ["abc123", "abc124"],
    ["one edit", "two edits"],
    ["melt", "quartz"],
  ] as const) {
    learnDictationEdit({ before, after });
    learnDictationEdit({ before, after });
    expect(correctDictation(before)).toBe(before);
  }
  expect(await store.getItem()).toBeNull();
});

it("preserves cues and named fillers on both sides of a preview boundary", () => {
  expect(removeSpeechFillerWords("Uh, Make it red, UH  NO, blue. Uh nope.", "en", "uh no")).toBe(
    "Make it red, UH NO, blue. nope.",
  );
  expect(removeSpeechFillerWords("I think, uh, we can't. But yep.", "en")).toBe(
    "I think, we can't.",
  );
  expect(previewWithoutFillers({ committed: "Keep the word", tentative: "um." }, "en")).toEqual({
    committed: "Keep the word",
    tentative: " um.",
  });
  expect(removeSpeechFillerWords("First um\r\n\r\nuh Second.", "en")).toBe("First\r\n\r\nSecond.");
});

it("rejects model cleanups that lose a negative, hedge or named sound", () => {
  expect(preservesSpeechIntent("I do not agree.", "I agree.")).toBe(false);
  expect(preservesSpeechIntent("Maybe we could go.", "We could go.")).toBe(false);
  expect(preservesSpeechIntent("Write um or uh.", "Write.")).toBe(false);
  expect(preservesSpeechIntent("Um, I think it’s done.", "I think it's done.")).toBe(true);
});
