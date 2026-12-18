import { expect, it } from "vite-plus/test";

import { readInlineReplyDraft, useInlineReplyStore } from "./inlineReplyStore";

const answer = (questionId: string, text = "") => ({
  questionId,
  selections: [],
  text,
  skipped: false,
});
const reaction = {
  messageId: "m",
  paragraphIndex: 0,
  paragraph: "P",
  kind: "down",
  comment: "",
} as const;

it("hides a sent draft at once, keeps it readable for the send, and drops it once accepted", () => {
  const store = useInlineReplyStore.getState();
  store.setAnswer("t1", answer("q", "yes"));
  store.setReaction("t1", reaction);
  store.beginSend("t1");
  expect(useInlineReplyStore.getState().drafts.t1).toBeUndefined();
  expect(readInlineReplyDraft("t1").answers.q?.text).toBe("yes");
  store.markSent("t1");
  store.settleSend("t1");
  expect(readInlineReplyDraft("t1")).toEqual({ answers: {}, reactions: {} });
});

it("puts an unaccepted draft back, without overwriting what was entered since", () => {
  const store = useInlineReplyStore.getState();
  store.setAnswer("t2", answer("q", "first"));
  store.setAnswer("t2", answer("r", "old"));
  store.setReaction("t2", reaction);
  store.beginSend("t2");
  store.setAnswer("t2", answer("r", "new"));
  store.settleSend("t2");
  const draft = useInlineReplyStore.getState().drafts.t2!;
  expect(draft.answers.q?.text).toBe("first");
  expect(draft.answers.r?.text).toBe("new");
  expect(Object.keys(draft.reactions)).toEqual(["m#0"]);
});
