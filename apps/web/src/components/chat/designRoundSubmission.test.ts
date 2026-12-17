import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { removeLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import {
  acknowledgeDesignRoundSubmission,
  designRoundSubmissionInFlight,
  pendingSubmission,
  readDesignRoundSubmission,
  setDesignRoundSubmissionInFlight,
  submitsDesignAnswers,
} from "./designRoundSubmission";

const option = (title: string) => ({
  title,
  description: title,
  page: { attachmentId: title, title, height: 200 },
});
const layout = {
  key: "layout",
  revision: "0",
  question: "How should it look?",
  X: option("Cards"),
  Y: option("List"),
};
const details = {
  key: "details",
  revision: "0",
  question: "How much detail?",
  X: option("Compact cards"),
  Y: option("Full cards"),
  builtOn: { key: "layout", ifY: { X: option("Compact list"), Y: option("Full list") } },
};
const saved = { source: "", round: { title: "Layout study", steps: [layout, details] } };

describe("pending design round answers", () => {
  it("includes every answered step of a complete round and identifies the basis", () => {
    expect(
      pendingSubmission({ ...saved, answers: { "layout:0": "Y", "details:0": "X" } }),
    ).toMatchObject({
      answered: 2,
      total: 2,
      text: [
        "## Answers",
        "",
        "Design round: Layout study",
        "- layout · How should it look?: Y · List",
        "- details · How much detail?: X · Compact list (drawn on layout: Y · List)",
      ].join("\n"),
    });
  });

  it("sends a partial round, then only new or changed answers", () => {
    const first = pendingSubmission({ ...saved, answers: { "layout:0": "X" } });
    expect(first?.text).toContain(
      "- layout · How should it look?: X · Cards\nNot answered yet: details",
    );
    expect(
      pendingSubmission({ ...saved, answers: { "layout:0": "X" }, sent: first?.sent }),
    ).toBeNull();
    const changed = pendingSubmission({
      ...saved,
      answers: { "layout:0": "Y" },
      sent: first?.sent,
    });
    expect(changed?.text).toMatch(/^## Changed answers/);
    const full = pendingSubmission({
      ...saved,
      answers: { "layout:0": "Y", "details:0": "Like both" },
      sent: first?.sent,
    });
    expect(full?.text).toMatch(/^## Answers/);
    expect(full?.text).toContain("Like both (drawn on layout: Y · List)");
  });

  it("resends a built-on answer when its basis changes", () => {
    const pending = pendingSubmission({
      ...saved,
      answers: { "layout:0": "Y", "details:0": "Y" },
      sent: { "layout:0": "X", "details:0": "Y" },
    });
    expect(pending?.text).toMatch(/^## Answers/);
    expect(pending?.text).toContain("- details · How much detail?: Y · Full list");
  });

  it("includes notes even when no picks have been made", () => {
    const pending = pendingSubmission({ ...saved, answers: {}, notes: ["Consider stripes"] });
    expect(pending?.text).toBe(
      "## Answers\n\nDesign round: Layout study\nNotes:\n- Consider stripes\nNot answered yet: layout, details",
    );
  });

  it("keeps notes added during a typing hold available to the next send", () => {
    const key = "design-round-hold";
    const writeNotes = (notes: string[]) =>
      setLocalStorageItem(
        key,
        { ...saved, source: JSON.stringify(saved.round), answers: {}, notes },
        Schema.Unknown,
      );
    writeNotes(["First"]);
    const first = readDesignRoundSubmission(key, saved.round)!;
    setDesignRoundSubmissionInFlight(first, true);
    writeNotes(["First", "Second"]);
    const second = readDesignRoundSubmission(key, saved.round)!;
    setDesignRoundSubmissionInFlight(second, true);
    using _cleanup = {
      [Symbol.dispose]: () => {
        setDesignRoundSubmissionInFlight(first, false);
        setDesignRoundSubmissionInFlight(second, false);
        removeLocalStorageItem(key);
      },
    };
    expect(designRoundSubmissionInFlight({ ...first })).toBe(true);
    writeNotes(["First", "Second", "Third"]);
    expect(designRoundSubmissionInFlight(readDesignRoundSubmission(key, saved.round)!)).toBe(false);
    acknowledgeDesignRoundSubmission(first);
    expect(readDesignRoundSubmission(key, saved.round)?.notes).toEqual(["Second", "Third"]);
    acknowledgeDesignRoundSubmission(second);
    expect(readDesignRoundSubmission(key, saved.round)?.notes).toEqual(["Third"]);
  });

  it("turns back on for changed pending answers", () => {
    const first = pendingSubmission({ ...saved, answers: { "layout:0": "X" } })!;
    const second = pendingSubmission({ ...saved, answers: { "layout:0": "Y" } })!;
    expect(submitsDesignAnswers(first.text, undefined)).toBe(true);
    expect(submitsDesignAnswers(first.text, first.text)).toBe(false);
    expect(submitsDesignAnswers(second.text, first.text)).toBe(true);
  });
});
