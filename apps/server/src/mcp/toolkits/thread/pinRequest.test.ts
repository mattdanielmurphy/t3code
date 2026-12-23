import { expect, it } from "@effect/vitest";

import { asksToPin } from "./pinRequest.ts";

it.each([
  "Pin the Mattinee thread please",
  "pin it",
  "No, pin this one",
  "Can you pin this?",
  "I want you to pin the release thread",
  "Start a thread for the release and pin it",
  "I didn't mean that one. Pin the other thread",
  "Keep it pinned",
])("takes %j as a request to pin", (text) => {
  expect(asksToPin(text)).toBe(true);
});

it.each([
  "I didn't pin these",
  "I didn’t pin these",
  "Do not pin this",
  "Do not, under any circumstances, pin this",
  "Don't start or pin anything",
  "Stop pinning threads",
  "Why are these pinned?",
  "Did you pin this?",
  "How do I pin a thread?",
  "Agents start threads and pin them",
  "Unpin the release thread",
  "Pin button is broken",
  "Leave pinned threads alone",
  "Start a thread for the release",
  "",
])("does not take %j as a request to pin", (text) => {
  expect(asksToPin(text)).toBe(false);
});
