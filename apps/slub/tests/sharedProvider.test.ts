import { expect, it, vi } from "vite-plus/test";

import { threadsWithUsualProvider } from "../sharedProvider.ts";

it("resolves each stack once and hides only single-provider rows in the largest group", () => {
  const threads = [["a"], ["a"], ["b"], ["b", "a"], []];
  const resolve = vi.fn((thread: string[]) => thread);
  const hidden = threadsWithUsualProvider(threads, resolve);
  expect(threads.map((thread) => hidden.has(thread))).toEqual([true, true, false, false, false]);
  expect(resolve).toHaveBeenCalledTimes(threads.length);
});

it("breaks ties by first appearance, even when another provider reaches the count first", () => {
  const threads = [["a"], ["b"], ["b"], ["a"]];
  const hidden = threadsWithUsualProvider(threads, (thread) => thread);
  expect(threads.map((thread) => hidden.has(thread))).toEqual([true, false, false, true]);
});

it("hides nothing without a single-provider row", () => {
  expect(threadsWithUsualProvider([["a", "b"]], (thread) => thread).size).toBe(0);
  expect(threadsWithUsualProvider([], () => []).size).toBe(0);
});
