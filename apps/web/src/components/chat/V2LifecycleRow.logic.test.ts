import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { modelSwitchContinuity, subagentResumedSince } from "./V2LifecycleRow.logic";

const failedAt = "2026-10-09T12:21:00.000Z";
const beforeFailure = DateTime.makeUnsafe("2026-10-09T12:05:00.000Z");
const afterFailure = DateTime.makeUnsafe("2026-10-09T12:48:00.000Z");

describe("subagentResumedSince", () => {
  it("is true while it runs even when the notification was delivered after the resume", () => {
    expect(
      subagentResumedSince(
        { status: "running", startedAt: afterFailure },
        "2026-10-09T12:50:00.000Z",
      ),
    ).toBe(true);
  });

  // regression: #18099 a resumed subagent's old failure notification row showed failed instead of resumed
  it("is true once a run started after the notification has settled", () => {
    expect(subagentResumedSince({ status: "completed", startedAt: afterFailure }, failedAt)).toBe(
      true,
    );
  });

  it("is false for the run the notification reported on", () => {
    expect(subagentResumedSince({ status: "failed", startedAt: beforeFailure }, failedAt)).toBe(
      false,
    );
  });
});

describe("model switch evidence", () => {
  const from = { instanceId: "test", model: "before" };
  const first = {
    id: "first",
    ordinal: 1,
    providerThreadId: "same",
    contextHandoffId: null,
    modelSelection: from,
  };
  const second = {
    ...first,
    id: "second",
    ordinal: 2,
    modelSelection: { ...from, model: "after" },
  };
  it("confirms the same provider thread after a model change", () => {
    expect(modelSwitchContinuity([second, first], second.id, from, false)).toBe("continued");
  });
  it("does not infer a transfer from a divider when evidence is absent or conflicts", () => {
    for (const change of [
      { providerThreadId: null },
      { providerThreadId: "different" },
      { ordinal: 3 },
      { contextHandoffId: "brief" },
    ]) {
      expect(modelSwitchContinuity([first, { ...second, ...change }], second.id, from, false)).toBe(
        "unknown",
      );
    }
    expect(modelSwitchContinuity([first], null, from, false)).toBe("unknown");
    expect(
      modelSwitchContinuity([first, second], second.id, { ...from, model: "other" }, false),
    ).toBe("unknown");
    expect(modelSwitchContinuity([first, second], second.id, from, true)).toBe("fresh");
  });
});
