import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import { SlubModelReveal } from "../ModelReveal";
import { claudeFamilyIcon } from "../ModelIcons";

type Tunable = { tune: (t: Record<string, number>) => void };
const reveal = () => (window as unknown as { HUDReveal: Tunable }).HUDReveal;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Composer(props: { arrivalKey: string }) {
  return (
    <form>
      <button type="button">
        <SlubModelReveal arrivalKey={props.arrivalKey} icon={<i>I</i>} label="Claude Opus 5.5" />
      </button>
      <div data-testid="composer-editor" contentEditable suppressContentEditableWarning>
        <p>text</p>
      </div>
    </form>
  );
}

const open = (root: Element) => root.querySelector(".hk-reveal")!.getAttribute("data-open");

it("reveals on arrival once, keeps the name readable, and opens on hover", async () => {
  reveal().tune({ "reveal.outMs": 0, "reveal.holdMs": 120 });
  // The test frame is not the focused window; arriving on a thread only reveals when it is.
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  await using screen = await render(<Composer arrivalKey="a" />);
  const root = screen.container;
  expect(root.querySelector("[data-chat-provider-model-picker-label]")?.textContent).toBe(
    "Claude Opus 5.5",
  );
  expect(open(root)).toBe("true");
  await wait(400);
  expect(open(root)).toBe("false");

  // Arrival already used: clicking into the editor right after does not show it a second time.
  await userEvent.click(root.querySelector('[data-testid="composer-editor"]')!);
  expect(open(root)).toBe("false");

  await userEvent.hover(root.querySelector("button")!);
  expect(open(root)).toBe("true");
  await userEvent.unhover(root.querySelector("button")!);
  await wait(400);
  expect(open(root)).toBe("false");
});

it("picks the quill, column and fox for Claude families only", () => {
  expect(claudeFamilyIcon("claudeAgent", { slug: "claude-opus-5-5" })).not.toBeNull();
  expect(claudeFamilyIcon("claudeAgent", "claude-fable-5-2")).not.toBeNull();
  expect(claudeFamilyIcon("claudeAgent", { name: "Claude Sonnet 5.5" })).not.toBeNull();
  expect(claudeFamilyIcon("claudeAgent", "claude-haiku-5-5")).toBeNull();
  expect(claudeFamilyIcon("codex", "claude-opus-5-5")).toBeNull();
});
