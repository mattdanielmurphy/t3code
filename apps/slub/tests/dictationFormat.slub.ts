import { describe, expect, it } from "vite-plus/test";
import { formatSlubDictation } from "../dictationFormatContract";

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
