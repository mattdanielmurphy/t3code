import type { ThreadQuestion, ThreadQuestionAnswer } from "@t3tools/contracts";
import { useState, type ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
  }: Children & {
    onPress: () => void;
    disabled: boolean;
    accessibilityLabel: string;
    accessibilityState: { checked: boolean };
  }) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState.checked}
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

import { ThreadQuestionsCard } from "./ThreadQuestionsCard";

function setup(questions: readonly ThreadQuestion[], canOperateThread = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let answers: Record<string, ThreadQuestionAnswer> = {};
  const onSend = vi.fn();
  function Harness() {
    const [draft, setDraft] = useState(answers);
    answers = draft;
    return (
      <ThreadQuestionsCard
        questions={questions}
        answers={draft}
        canOperateThread={canOperateThread}
        sending={false}
        held={false}
        onChange={(answer) => setDraft((current) => ({ ...current, [answer.questionId]: answer }))}
        onSend={onSend}
      />
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<Harness />));
  const button = (label: string) => {
    const result = [...container.querySelectorAll("button")].find(
      (node) => node.getAttribute("aria-label") === label || node.textContent === label,
    );
    if (!result) throw new Error(`Missing button: ${label}`);
    return result;
  };
  return {
    button,
    get answers() {
      return answers;
    },
    onSend,
    press(label: string) {
      act(() => button(label).click());
    },
    type(text: string) {
      const input = container.querySelector("input")!;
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

const question = {
  id: "format",
  text: "Which format?",
  options: [{ label: "JSON", description: "Machine readable" }, { label: "YAML" }],
};

it("shows each single selection, supports toggling it off, and clears skip when an answer changes", () => {
  using screen = setup([question]);
  screen.press("JSON");
  expect(screen.button("JSON").getAttribute("aria-pressed")).toBe("true");
  screen.press("YAML");
  expect(screen.answers.format?.selections).toEqual(["YAML"]);
  expect(screen.button("JSON").getAttribute("aria-pressed")).toBe("false");
  screen.press("YAML");
  expect(screen.answers.format?.selections).toEqual([]);
  screen.press("Skip");
  expect(screen.answers.format?.skipped).toBe(true);
  screen.press("Skipped");
  expect(screen.answers.format?.skipped).toBe(false);
  screen.press("Skip");
  screen.type("Plain text");
  expect(screen.answers.format).toEqual({
    questionId: "format",
    selections: [],
    text: "Plain text",
    skipped: false,
  });
});

it("keeps multiple selections together with an Other answer and has no Send of its own", () => {
  using screen = setup([{ ...question, multiSelect: true, required: true }]);
  screen.press("JSON");
  screen.press("YAML");
  screen.type("Also XML");
  expect(screen.answers.format).toEqual({
    questionId: "format",
    selections: ["JSON", "YAML"],
    text: "Also XML",
    skipped: false,
  });
  screen.press("JSON");
  expect(screen.answers.format?.selections).toEqual(["YAML"]);
  // The composer's Send carries the answers; the questions inside the message have no button.
  expect(() => screen.button("Send answers")).toThrow();
  expect(screen.onSend).not.toHaveBeenCalled();
});

it("makes every question control read only for viewers", () => {
  using screen = setup([question], false);
  expect(screen.button("JSON").disabled).toBe(true);
  expect(screen.button("Skip").disabled).toBe(true);
  screen.press("JSON");
  screen.press("Skip");
  expect(screen.answers).toEqual({});
});
