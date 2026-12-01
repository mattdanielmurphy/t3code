import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import {
  SETTLEMENTS_KEPT,
  ThreadSettlementInput,
  ThreadSettlements,
  cleanSettlementInput,
  settlementsPatch,
  splitSettlements,
} from "../settlement";

const decodeSettlements = Schema.decodeSync(ThreadSettlements);

it("drops an empty note and keeps nothing for a plain settle", () => {
  expect(cleanSettlementInput(undefined)).toBeUndefined();
  expect(cleanSettlementInput({})).toBeUndefined();
  expect(cleanSettlementInput({ note: "  \n " })).toBeUndefined();
  expect(cleanSettlementInput({ note: "  worked fine  " })).toEqual({ note: "worked fine" });
  expect(cleanSettlementInput({ outcome: "on_hold" })).toEqual({ outcome: "on_hold" });
  expect(cleanSettlementInput({ note: "x", outcome: "worked" })).toEqual({
    note: "x",
    outcome: "worked",
  });
});

it("appends a settlement only when the command carries one, and keeps the newest few", () => {
  expect(settlementsPatch(undefined, undefined, "2026-11-30T10:00:00.000Z", null)).toEqual({});
  expect(settlementsPatch([], { note: " " }, "2026-11-30T10:00:00.000Z", null)).toEqual({});
  const first = settlementsPatch(
    undefined,
    { note: "Works", outcome: "worked" },
    "2026-11-30T10:00:00.000Z",
    null,
  );
  expect(first).toEqual({
    settlements: [{ settledAt: "2026-11-30T10:00:00.000Z", note: "Works", outcome: "worked" }],
  });
  const many = Array.from({ length: SETTLEMENTS_KEPT + 3 }, (_, index) => ({
    settledAt: `2026-11-30T10:${String(index).padStart(2, "0")}:00.000Z`,
    note: `n${index}`,
  }));
  const trimmed = settlementsPatch(many, { outcome: "worked" }, "2026-11-30T11:00:00.000Z", null);
  expect(trimmed.settlements).toHaveLength(SETTLEMENTS_KEPT);
  expect(trimmed.settlements?.at(-1)).toEqual({
    settledAt: "2026-11-30T11:00:00.000Z",
    outcome: "worked",
  });
});

it("replaces the note saved with the current settle when one is added to it later", () => {
  const old = { settledAt: "2026-11-30T09:00:00.000Z", note: "old" };
  const current = { settledAt: "2026-11-30T10:00:00.000Z", note: "first" };
  const patch = settlementsPatch(
    [old, current],
    { note: "second", outcome: "on_hold" },
    "2026-11-30T10:05:00.000Z",
    "2026-11-30T10:00:00.000Z",
  );
  expect(patch.settlements).toEqual([
    old,
    { settledAt: "2026-11-30T10:05:00.000Z", note: "second", outcome: "on_hold" },
  ]);
  // A fresh settle after an unsettle keeps the earlier note as history.
  expect(
    settlementsPatch([old, current], { note: "again" }, "2026-11-30T12:00:00.000Z", null)
      .settlements,
  ).toEqual([old, current, { settledAt: "2026-11-30T12:00:00.000Z", note: "again" }]);
});

it("shows the settlement saved with this settle as current and the rest as history", () => {
  const old = {
    settledAt: "2026-11-30T09:00:00.000Z",
    note: "old",
    outcome: "didnt_work" as const,
  };
  const fresh = { settledAt: "2026-11-30T10:00:00.000Z", note: "new" };
  expect(
    splitSettlements([old, fresh], { settled: true, settledAt: "2026-11-30T10:00:00.000Z" }),
  ).toEqual({ current: fresh, history: [old] });
  // Note added to a settle that already happened.
  expect(
    splitSettlements([old, fresh], { settled: true, settledAt: "2026-11-30T09:30:00.000Z" }),
  ).toEqual({ current: fresh, history: [old] });
  // A plain re-settle after the note: the old note is history, not the current settlement.
  expect(
    splitSettlements([old, fresh], { settled: true, settledAt: "2026-11-30T12:00:00.000Z" }),
  ).toEqual({ current: undefined, history: [old, fresh] });
  // Unsettled threads keep every settlement as history.
  expect(splitSettlements([old, fresh], { settled: false, settledAt: null })).toEqual({
    current: undefined,
    history: [old, fresh],
  });
  expect(splitSettlements(undefined, { settled: true, settledAt: null })).toEqual({
    current: undefined,
    history: [],
  });
});

it("decodes command input and stored settlements, accepts a long note, rejects an unknown outcome", () => {
  const decode = Schema.decodeUnknownSync(ThreadSettlementInput);
  expect(decode({ note: "ok", outcome: "worked" })).toEqual({ note: "ok", outcome: "worked" });
  expect(decode({})).toEqual({});
  expect(decode({ note: "x".repeat(5000) }).note).toHaveLength(5000);
  expect(() => decode({ outcome: "great" })).toThrow();
  expect(decodeSettlements([{ settledAt: "2026-11-30T10:00:00.000Z" }])).toEqual([
    { settledAt: "2026-11-30T10:00:00.000Z" },
  ]);
});

it("keeps images and files with a note, and an attachment alone is enough to save", () => {
  const image = {
    type: "image" as const,
    id: "pending-0b8f1c2e-1111-4222-8333-444455556666",
    name: "screenshot.png",
    mimeType: "image/png",
    sizeBytes: 1234,
  };
  const decode = Schema.decodeUnknownSync(ThreadSettlementInput);
  expect(decode({ attachments: [image] })).toEqual({ attachments: [image] });
  expect(cleanSettlementInput({ note: " see this ", attachments: [image] })).toEqual({
    note: "see this",
    attachments: [image],
  });
  expect(cleanSettlementInput({ attachments: [image] })).toEqual({ attachments: [image] });
  expect(cleanSettlementInput({ attachments: [] })).toBeUndefined();
  const patch = settlementsPatch(
    undefined,
    { attachments: [image] },
    "2026-11-30T10:00:00.000Z",
    null,
  );
  expect(patch.settlements).toEqual([
    { settledAt: "2026-11-30T10:00:00.000Z", attachments: [image] },
  ]);
});
