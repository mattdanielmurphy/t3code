import { describe, expect, it } from "vite-plus/test";
import { DictationEvidence, formatSlubDictation } from "../dictationFormatContract";

it("drops unsupported silence and steady background sign-offs while preserving speech and quoted words", () => {
  const sound = new DictationEvidence();
  sound.feed(new Float32Array(16000));
  expect(sound.clean("Thank you.")).toBe("");
  const fan = new DictationEvidence();
  fan.feed(Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i * 0.05) * 0.008));
  expect(fan.clean("Thank you.")).toBe("");
  sound.feed(new Float32Array(4000).fill(0.05));
  sound.feed(new Float32Array(16000));
  expect(sound.clean("Thank you.")).toBe("Thank you.");
  const line = "Open the new thread menu, or if sent by triage,";
  expect(sound.clean(line + " Thank you.", line)).toBe(line);
  expect(sound.clean(line + " Thank you.", line + " thank you")).toBe(line + " Thank you.");
  expect(sound.clean(line + " Thank you.")).toBe(line + " Thank you.");
  sound.heard(line);
  sound.feed(new Float32Array(4800).fill(0.05));
  sound.feed(new Float32Array(8000));
  expect(sound.clean(line + " Thank you.")).toBe(line + " Thank you.");
  expect(sound.clean(line + " “Thank you.”", line)).toBe(line + " “Thank you.”");
  expect(sound.clean("Ask Hootie to say, Thank you.", "Ask Hootie to say")).toBe(
    "Ask Hootie to say, Thank you.",
  );
});

describe("dictation product names and abbreviations", () => {
  it("restores the spelling of app names, including collapsed and mixed-case recognition", () => {
    expect(
      formatSlubDictation("Open SlubCode, slubkeyboard, and SLUB CHAT in slubminders.", "en-US"),
    ).toBe("Open Slub Code, Slub Keyboard, and Slub Chat in Slubminders.");
    expect(formatSlubDictation("slub code’s version", "en")).toBe("Slub Code’s version");
  });

  it("abbreviates widely used Latin without duplicating sentence punctuation", () => {
    expect(
      formatSlubDictation("Et cetera. Add more, exempli gratia apples, id est fruit.", "en"),
    ).toBe("Etc. Add more, e.g. apples, i.e. fruit.");
    expect(formatSlubDictation("Smith et alia, etcetera", "auto")).toBe("Smith et al., etc.");
    expect(formatSlubDictation("for example, per se, vice versa, etc.", "en-US")).toBe(
      "for example, per se, vice versa, etc.",
    );
  });

  it("leaves literals, paths, domains, longer words and non-English Latin untouched", () => {
    const unchanged =
      'Say “et cetera” or "SlubCode", open /etcetera or slubcode.test, then try slubcodebase.';
    expect(formatSlubDictation(unchanged, "en")).toBe(unchanged);
    expect(formatSlubDictation("Don't spell 'et cetera' in a quote, etcetera.", "en")).toBe(
      "Don't spell 'et cetera' in a quote, etc.",
    );
    expect(formatSlubDictation("slubcode, et cetera", "fr-CA")).toBe("Slub Code, et cetera");
  });
});
