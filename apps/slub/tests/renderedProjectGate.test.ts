import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  createRenderedProjectGate,
  waitForRetargetedRender,
  type RenderedProject,
} from "../renderedProjectGate.ts";

const NO_PROJECT: RenderedProject = { environmentId: "env-1", projectId: "scratch" };
const MATTINEE: RenderedProject = { environmentId: "env-1", projectId: "mattinee" };

afterEach(() => {
  vi.useRealTimers();
});

// The 2026-12-06 race: the old send waited one setTimeout(0) and assumed React had re-rendered
// with the moved draft by then. Here the re-render lands well after that tick.
it("holds a retargeted send until the composer renders the moved draft, however late", async () => {
  vi.useFakeTimers();
  const gate = createRenderedProjectGate();
  gate.commit(NO_PROJECT);
  let settled: boolean | undefined;
  void waitForRetargetedRender({
    pendingDefault: Promise.resolve(),
    gate,
    target: () => MATTINEE,
  }).then((value) => {
    settled = value;
  });
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(500);
  expect(settled).toBeUndefined();
  gate.commit(NO_PROJECT);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBeUndefined();
  gate.commit(MATTINEE);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
});

it("resolves at once when the moved draft already rendered", async () => {
  const gate = createRenderedProjectGate();
  gate.commit(MATTINEE);
  await expect(
    waitForRetargetedRender({ pendingDefault: null, gate, target: () => MATTINEE }),
  ).resolves.toBe(true);
});

it("gives up instead of sending to the old project when the moved draft never renders", async () => {
  vi.useFakeTimers();
  const gate = createRenderedProjectGate();
  gate.commit(NO_PROJECT);
  const result = waitForRetargetedRender({
    pendingDefault: null,
    gate,
    target: () => MATTINEE,
    timeoutMs: 1_000,
  });
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(result).resolves.toBe(false);
});

it("follows the draft if it moves again while waiting", async () => {
  vi.useFakeTimers();
  const gate = createRenderedProjectGate();
  gate.commit(NO_PROJECT);
  let target: RenderedProject = MATTINEE;
  let settled: boolean | undefined;
  void gate
    .waitFor(() => target, 1_000)
    .then((value) => {
      settled = value;
    });
  target = { environmentId: "env-1", projectId: "spacetime" };
  gate.commit(MATTINEE);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBeUndefined();
  gate.commit(target);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
});
