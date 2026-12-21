import { describe, expect, it } from "vite-plus/test";
import { sentMessageEditText } from "../sentMessageEditText";

describe("sent message edit payloads", () => {
  it("sends distant changes in order with adjacent sentences and omissions", () => {
    const before = [
      "Opening that should be omitted.",
      "We settled the schedule.",
      "The call is on Tuesday.",
      "Guests have the invitation.",
      "An unrelated paragraph.",
      "The budget is approved.",
      "The price is $20.",
      "Contact me for questions.",
      "Closing that should be omitted.",
    ].join(" ");
    const after = before.replace("Tuesday", "Friday").replace("$20", "$25");
    const correction = sentMessageEditText(before, after);

    expect(correction).toContain("Context before: We settled the schedule. The call is on");
    expect(correction).toContain('Replace: "Tuesday"\nWith: "Friday"');
    expect(correction).toContain("Context after: . Guests have the invitation.");
    expect(correction).toContain('Replace: "20"\nWith: "25"');
    expect(correction).toContain("Contact me for questions.");
    expect(correction).toContain("…");
    expect(correction).not.toContain("should be omitted");
    expect(correction).not.toContain("An unrelated paragraph.");
    expect(correction.indexOf("Friday")).toBeLessThan(correction.indexOf("25"));
  });

  it("describes insertion and deletion with their anchors", () => {
    const before = "First sentence. Remove this sentence. Closing sentence.";
    expect(sentMessageEditText(before, "First sentence. Closing sentence.")).toContain(
      'Replace: "Remove this sentence. "\nDelete the quoted text.',
    );
    expect(
      sentMessageEditText(before, before.replace("Closing", "New sentence. Closing")),
    ).toContain('Insert: "New sentence. "');
  });
});
