import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerEnterGuardPill } from "./ComposerEnterGuardPill";
import { useComposerEnterGuard } from "./useComposerEnterGuard";

function Harness({ text, onSend }: { text: string; onSend: () => void }) {
  const { notice, guardEnterSend } = useComposerEnterGuard();
  return (
    <div className="relative pt-12">
      <ComposerEnterGuardPill notice={notice} />
      <textarea
        aria-label="composer"
        defaultValue={text}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          guardEnterSend(event.nativeEvent, text, onSend);
        }}
      />
    </div>
  );
}

it("holds an unfinished message once, then the second Enter sends it", async () => {
  const onSend = vi.fn();
  await using screen = await render(<Harness text="fix the tests and" onSend={onSend} />);
  await userEvent.click(screen.getByRole("textbox"));
  await userEvent.keyboard("{Enter}");
  expect(onSend).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Held back: looked unfinished. Enter again to send.");
  await userEvent.keyboard("{Enter}");
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("sends a finished message when Enter is released", async () => {
  const onSend = vi.fn();
  await using screen = await render(<Harness text="looks good" onSend={onSend} />);
  await userEvent.click(screen.getByRole("textbox"));
  await userEvent.keyboard("{Enter}");
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("holds a finished message when another key is held as Enter lands", async () => {
  const onSend = vi.fn();
  await using screen = await render(<Harness text="looks good" onSend={onSend} />);
  await userEvent.click(screen.getByRole("textbox"));
  await userEvent.keyboard("{d>}{Enter}{/d}");
  expect(onSend).not.toHaveBeenCalled();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Held back: another key was pressed with Enter. Enter again to send.");
});
