import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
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
