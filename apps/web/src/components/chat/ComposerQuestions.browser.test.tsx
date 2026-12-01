import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { registerCommands } from "~/shortcuts/dispatcher";
import { ComposerQuestions } from "./ComposerQuestions";

it("keeps the user's draft and focus when questions arrive and options are picked", async () => {
  const onChange = vi.fn();
  const onSendAnyway = vi.fn();
  const questions = [
    { id: "format", text: "Which format?", options: [{ label: "JSON" }, { label: "CSV" }] },
  ];
  const content = (show: boolean) => (
    <div>
      <ComposerQuestions
        questions={show ? questions : []}
        answers={{}}
        disabled={false}
        held={show}
        environmentId={EnvironmentId.make("environment")}
        onChange={onChange}
        onSendAnyway={onSendAnyway}
      />
      <textarea aria-label="Message" defaultValue="My unfinished reply" />
    </div>
  );
  await using screen = await render(content(false));
  await userEvent.click(screen.getByRole("textbox", { name: "Message" }));
  await screen.rerender(content(true));
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  await expect
    .element(screen.getByRole("textbox", { name: "Message" }))
    .toHaveValue("My unfinished reply");
  await userEvent.click(screen.getByRole("button", { name: "JSON", exact: true }));
  expect(onChange).toHaveBeenCalledWith({
    questionId: "format",
    selections: ["JSON"],
    text: "",
    skipped: false,
  });
  await expect.element(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Answer", exact: true }));
  await expect.element(screen.getByRole("button", { name: "JSON", exact: true })).toHaveFocus();
  await expect.element(screen.getByText("Press Enter again to send anyway.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Send anyway" }));
  expect(onSendAnyway).toHaveBeenCalledOnce();
  await screen.rerender(
    <ComposerQuestions
      questions={[{ ...questions[0]!, required: true }]}
      answers={{}}
      disabled={false}
      held
      environmentId={EnvironmentId.make("environment")}
      onChange={onChange}
      onSendAnyway={onSendAnyway}
    />,
  );
  await expect.element(screen.getByRole("button", { name: "Send anyway" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByText("Press Enter again to send anyway."))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Skip", exact: true }))
    .not.toBeInTheDocument();
  await screen.rerender(
    <ComposerQuestions
      questions={[{ id: "style", text: "Which style?" }]}
      answers={{}}
      disabled={false}
      held
      environmentId={EnvironmentId.make("environment")}
      onChange={onChange}
      onSendAnyway={onSendAnyway}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Answer", exact: true }));
  await expect
    .element(screen.getByRole("textbox", { name: "Other answer for: Which style?" }))
    .toHaveFocus();
});

it("lets bound app shortcuts out of the Other answer field and keeps plain typing in", async () => {
  const shortcut = vi.fn();
  const windowKeys = vi.fn();
  using stack = new DisposableStack();
  stack.defer(
    registerCommands(
      { "chat.newWithoutProject": shortcut },
      {
        keybindings: () => [
          {
            command: "chat.newWithoutProject",
            shortcut: {
              key: "n",
              metaKey: false,
              ctrlKey: true,
              shiftKey: false,
              altKey: true,
              modKey: false,
            },
          },
        ],
      },
    ),
  );
  window.addEventListener("keydown", windowKeys);
  stack.defer(() => window.removeEventListener("keydown", windowKeys));
  await using screen = await render(
    <ComposerQuestions
      questions={[
        {
          id: "style",
          text: "Which style?",
          options: [{ label: "Bold", description: "Heavier type for headings." }],
        },
      ]}
      answers={{}}
      disabled={false}
      held={false}
      environmentId={EnvironmentId.make("environment")}
      onChange={vi.fn()}
      onSendAnyway={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("textbox", { name: "Other answer for: Which style?" }));
  await userEvent.keyboard("x");
  expect(windowKeys).not.toHaveBeenCalled();
  await userEvent.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
  expect(shortcut).toHaveBeenCalledOnce();
  await userEvent.hover(screen.getByRole("button", { name: "Bold", exact: true }));
  await expect.element(screen.getByText("Heavier type for headings.")).toBeVisible();
});
