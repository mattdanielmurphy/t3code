import { assert, it } from "@effect/vitest";

import { makeRunawayGuard } from "./RunawayGuard.ts";

const MIN = 60_000;

it("holds the 7th automatic turn in one thread within 15 minutes", () => {
  const trips: Array<string> = [];
  const guard = makeRunawayGuard({ enabled: true, onTrip: (scope) => trips.push(scope) });
  for (let i = 0; i < 6; i++) assert.isFalse(guard.checkAutomatic("a", i * MIN).hold);
  const seventh = guard.checkAutomatic("a", 6 * MIN);
  assert.deepStrictEqual(seventh, { hold: true, scope: "thread", firstTrip: true });
  assert.deepStrictEqual(guard.checkAutomatic("a", 7 * MIN), {
    hold: true,
    scope: "thread",
    firstTrip: false,
  });
  assert.deepStrictEqual(trips, ["thread"]);
  // Other threads are unaffected.
  assert.isFalse(guard.checkAutomatic("b", 7 * MIN).hold);
});

it("a person's message resets the thread", () => {
  const guard = makeRunawayGuard({ enabled: true });
  for (let i = 0; i < 6; i++) guard.checkAutomatic("a", i);
  assert.isTrue(guard.checkAutomatic("a", 10).hold);
  guard.noteUserMessage("a");
  assert.isFalse(guard.checkAutomatic("a", 11).hold);
});

it("turns older than the window stop counting", () => {
  const guard = makeRunawayGuard({ enabled: true });
  for (let i = 0; i < 6; i++) guard.checkAutomatic("a", i);
  assert.isTrue(guard.checkAutomatic("a", 14 * MIN).hold);
  assert.isFalse(guard.checkAutomatic("a", 16 * MIN).hold);
});

it("holds every thread after 30 automatic turns app-wide", () => {
  const trips: Array<string> = [];
  const guard = makeRunawayGuard({ enabled: true, onTrip: (scope) => trips.push(scope) });
  for (let i = 0; i < 30; i++) assert.isFalse(guard.checkAutomatic(`t${i}`, i).hold);
  assert.deepStrictEqual(guard.checkAutomatic("fresh", 31), {
    hold: true,
    scope: "global",
    firstTrip: true,
  });
  assert.isTrue(guard.checkAutomatic("other", 32).hold);
  assert.deepStrictEqual(trips, ["global"]);
  // Once the window drains, automatic turns run again.
  assert.isFalse(guard.checkAutomatic("fresh", 16 * MIN).hold);
});
