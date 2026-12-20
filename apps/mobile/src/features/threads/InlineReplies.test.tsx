import type { ThreadQuestion } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
vi.mock("react-native", () => ({
  View: ({ children, accessibilityLabel }: Children & { accessibilityLabel?: string }) => (
    <div aria-label={accessibilityLabel}>{children}</div>
  ),
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
  }: Children & {
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel: string;
    accessibilityState?: { checked?: boolean };
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.checked}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
  AppTextInput: ({
    value,
    onChangeText,
    editable,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    editable: boolean;
    accessibilityLabel: string;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      disabled={!editable}
      onInput={(event) => onChangeText(event.currentTarget.value)}
    />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./ThreadMarkdownVideo", async () => {
  const { createContext } = await import("react");
  return { ThreadMediaVisibleContext: createContext(true) };
});

import {
  beginInlineReplySend,
  getInlineReplyDraft,
  resetInlineReplyDraftsForTest,
} from "../../state/inline-reply-drafts";
import {
  AssistantInlineReplies,
  AssistantReactionPicker,
  ConnectedThreadQuestions,
  InlineReactButton,
  OpenQuestionsPill,
  TrailingInlineQuestions,
  createQuestionAnchoring,
  type InlineRepliesValue,
} from "./InlineReplies";

const THREAD = "env:thread";
const format: ThreadQuestion = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON" }, { label: "YAML" }],
  askedInRunId: "run-2",
};
const later: ThreadQuestion = { id: "later", text: "Anything else?", askedInRunId: "run-3" };

const feed = [
  { type: "message" as const, message: { id: "user-1", role: "user", runId: null } },
  { type: "message" as const, message: { id: "a-1", role: "assistant", runId: "run-1" } },
  { type: "work" as const },
  { type: "message" as const, message: { id: "a-2", role: "assistant", runId: "run-2" } },
  { type: "message" as const, message: { id: "a-3", role: "assistant", runId: "run-2" } },
];

const PLAN = "First paragraph of the plan.\n\nSecond paragraph, with a choice.\n\nThird.";

function inlineValue(questions: readonly ThreadQuestion[], canReply = true): InlineRepliesValue {
  return {
    threadKey: THREAD,
    questions,
    canReply,
    onInputFocusChange: () => {},
    renderQuestions: (shown) => (
      <ConnectedThreadQuestions
        draftKey={THREAD}
        openQuestions={questions}
        questions={shown}
        canOperateThread={canReply}
        sending={false}
        onSend={() => {}}
      />
    ),
  };
}

function render(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(node));
  const button = (label: string) => {
    const found = [...container.querySelectorAll("button")].find(
      (node) => node.getAttribute("aria-label") === label || node.textContent === label,
    );
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };
  return {
    container,
    button,
    press(label: string) {
      act(() => button(label).click());
    },
    type(label: string, text: string) {
      const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      if (!input) throw new Error(`Missing input: ${label}`);
      act(() => {
        input.value = text;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    },
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

afterEach(() => resetInlineReplyDraftsForTest());

it("anchors each question in the last agent message of the run that asked it", () => {
  const anchor = createQuestionAnchoring();
  const questions = [format, later];
  const anchored = anchor(feed, questions);
  expect([...(anchored?.byMessageId ?? [])]).toEqual([["a-3", [format]]]);
  // Its run has no agent message on screen yet, so it trails the feed.
  expect(anchored?.trailing).toEqual([later]);
  // Same messages and questions: the same result, so the list doesn't redraw rows.
  expect(anchor([...feed], questions)).toBe(anchored);
  expect(anchor(feed, [])).toBeNull();
});

it("shows questions inside the asking message only, and answers collect in the thread", () => {
  const inline = inlineValue([format]);
  const anchored = createQuestionAnchoring()(feed, [format]);
  using screen = render(
    <>
      <AssistantInlineReplies
        inline={inline}
        messageId="a-2"
        questions={anchored?.byMessageId.get("a-2")}
      />
      <AssistantInlineReplies
        inline={inline}
        messageId="a-3"
        questions={anchored?.byMessageId.get("a-3")}
      />
    </>,
  );
  expect(screen.container.querySelectorAll('[aria-label="Questions from the agent"]')).toHaveLength(
    1,
  );
  expect(screen.container.textContent).toContain("Which format?");
  // No Send button inside the thread: the composer sends.
  expect(() => screen.button("Send answers")).toThrow();
  screen.press("YAML");
  screen.type("Other answer for Which format?", "Or TOML");
  expect(getInlineReplyDraft(THREAD).answers.format).toEqual({
    questionId: "format",
    selections: ["YAML"],
    text: "Or TOML",
    skipped: false,
  });
  screen.press("Skip");
  expect(getInlineReplyDraft(THREAD).answers.format?.skipped).toBe(true);
});

it("renders questions whose message isn't on screen after the newest message", () => {
  using screen = render(
    <TrailingInlineQuestions inline={inlineValue([later])} questions={[later]} />,
  );
  expect(screen.container.textContent).toContain("Anything else?");
});

it("reacts to paragraphs from the visible React button, one reaction each, removable", () => {
  const inline = inlineValue([]);
  using screen = render(
    <>
      <AssistantInlineReplies inline={inline} messageId="a-3" questions={undefined} />
      <AssistantReactionPicker inline={inline} messageId="a-3" text={PLAN} />
      <InlineReactButton inline={inline} messageId="a-3" text={PLAN} tintColor="#000" />
    </>,
  );
  screen.press("React to a paragraph");
  screen.press("👎 Disagree on: First paragraph of the plan.");
  screen.press("Why? on: Third.");
  expect(
    getInlineReplyDraft(THREAD).reactions.map((entry) => [entry.paragraphIndex, entry.kind]),
  ).toEqual([
    [0, "down"],
    [2, "why"],
  ]);
  // Comment opens its own field under the paragraph.
  screen.press("Comment on: Second paragraph, with a choice.");
  screen.type("Comment on: Second paragraph, with a choice.", "Pick the second option");
  expect(getInlineReplyDraft(THREAD).reactions[2]).toMatchObject({
    paragraphIndex: 1,
    paragraph: "Second paragraph, with a choice.",
    kind: "comment",
    comment: "Pick the second option",
  });

  // Done closes the picker; the pending reactions stay as chips you can tap away.
  screen.press("Done reacting");
  expect(screen.container.textContent).toContain("💬 Pick the second option");
  screen.press("Remove reaction 👎 Disagree on: First paragraph of the plan.");
  expect(getInlineReplyDraft(THREAD).reactions.map((entry) => entry.kind)).toEqual([
    "why",
    "comment",
  ]);
});

it("offers no reactions to viewers", () => {
  using screen = render(
    <InlineReactButton
      inline={inlineValue([], false)}
      messageId="a-3"
      text={PLAN}
      tintColor="#000"
    />,
  );
  expect(() => screen.button("React to a paragraph")).toThrow();
});

it("keeps the quoted paragraph with the comment field and ignores late speech after removal", () => {
  let commit = (_text: string) => {};
  let excerpt = "";
  const inline: InlineRepliesValue = {
    ...inlineValue([]),
    renderComment: ({ reaction, onChange }) => {
      commit = onChange;
      excerpt = reaction.paragraph;
      return null;
    },
  };
  using screen = render(
    <>
      <AssistantReactionPicker inline={inline} messageId="quoted" text={PLAN} />
      <InlineReactButton inline={inline} messageId="quoted" text={PLAN} tintColor="#000" />
    </>,
  );
  screen.press("React to a paragraph");
  const option = "Comment on: Second paragraph, with a choice.";
  screen.press(option);
  expect(excerpt).toBe("Second paragraph, with a choice.");
  const burst = commit;
  act(() => {
    burst("My");
    burst("My answer");
  });
  expect(getInlineReplyDraft(THREAD).reactions[0]?.comment).toBe("My answer");
  screen.press(option);
  act(() => commit("Arrived late"));
  expect(getInlineReplyDraft(THREAD).reactions).toEqual([]);
});

it("names how many questions are open and scrolls to them", () => {
  const onPress = vi.fn();
  using screen = render(<OpenQuestionsPill count={2} onPress={onPress} />);
  screen.press("2 questions open. Scroll to the questions.");
  expect(onPress).toHaveBeenCalledOnce();
});

it("highlights held questions until they're answered", () => {
  const questions = [format];
  expect(beginInlineReplySend(THREAD, questions).kind).toBe("hold");
  using screen = render(inlineValue(questions).renderQuestions(questions));
  const note = "Answer the open questions, or tap Send again to skip the optional ones.";
  expect(screen.container.textContent).toContain(note);
  screen.press("JSON");
  expect(screen.container.textContent).not.toContain(note);
});
