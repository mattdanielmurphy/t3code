import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import { ComposerControl } from "../../web/src/components/chat/ComposerControl";
import { SlubModelChip } from "../ModelChip";
import { SlubModelReveal } from "../ModelReveal";
import { modelFamilyIcon } from "../ModelIcons";
import "../../web/src/index.css";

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

it("picks family icons for Claude and ChatGPT models only", () => {
  expect(modelFamilyIcon("claudeAgent", { slug: "claude-opus-5-5" })).not.toBeNull();
  expect(modelFamilyIcon("claudeAgent", "claude-fable-5-2")).not.toBeNull();
  expect(modelFamilyIcon("claudeAgent", { name: "Claude Sonnet 5.5" })).not.toBeNull();
  expect(modelFamilyIcon("claudeAgent", "claude-haiku-5-5")).not.toBeNull();
  for (const slug of ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"])
    expect(modelFamilyIcon("codex", slug)).not.toBeNull();
  expect(modelFamilyIcon("codex", "gpt-6.1-console")).toBeNull();
  expect(modelFamilyIcon("opencode", "gpt-6-luna")).toBeNull();
  expect(modelFamilyIcon("codex", "claude-opus-5-5")).toBeNull();
});

function Chip() {
  return (
    <form>
      <SlubModelChip>
        <ComposerControl data-testid="model-part">
          <SlubModelReveal arrivalKey="x" icon={<i>I</i>} label="Claude Opus 5.5 gypsy" />
        </ComposerControl>
        <ComposerControl data-testid="effort-part">Auto</ComposerControl>
      </SlubModelChip>
      <div data-testid="composer-editor" contentEditable suppressContentEditableWarning>
        <p>text</p>
      </div>
    </form>
  );
}

it("reveals the name when either part of the model and effort chip is hovered", async () => {
  reveal().tune({ "reveal.outMs": 0, "reveal.holdMs": 120 });
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  await using screen = await render(<Chip />);
  const root = screen.container;
  const effort = root.querySelector<HTMLElement>('[data-testid="effort-part"]')!;
  const model = root.querySelector<HTMLElement>('[data-testid="model-part"]')!;
  expect(open(root)).toBe("false");
  await userEvent.hover(effort);
  expect(open(root)).toBe("true");
  await userEvent.unhover(effort);
  await wait(400);
  expect(open(root)).toBe("false");
  await userEvent.hover(model);
  expect(open(root)).toBe("true");
});

it("keeps the whole name, descenders included, inside the revealed label", async () => {
  reveal().tune({ "reveal.outMs": 0, "reveal.holdMs": 5000 });
  using _focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  await using screen = await render(<Chip />);
  const root = screen.container;
  await userEvent.hover(root.querySelector<HTMLElement>('[data-testid="effort-part"]')!);
  await wait(100);
  const label = root.querySelector<HTMLElement>("[data-chat-provider-model-picker-label]")!;
  const text = label.querySelector<HTMLElement>(".rv-label > span, span") ?? label;
  const clip = label.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(text);
  const glyphs = range.getBoundingClientRect();
  // Nothing is cut off vertically: the clipping box is at least as tall as the text it holds.
  expect(label.scrollHeight).toBeLessThanOrEqual(Math.ceil(clip.height));
  expect(glyphs.top).toBeGreaterThanOrEqual(clip.top - 1);
  expect(glyphs.bottom).toBeLessThanOrEqual(clip.bottom + 1);
  expect(Math.ceil(glyphs.width)).toBeLessThanOrEqual(Math.ceil(clip.width));
});

it("keeps the box's outer corners round while an open menu adds focus guards beside a button", async () => {
  await using screen = await render(
    <SlubModelChip>
      <span data-guard />
      <ComposerControl data-testid="model-part">M</ComposerControl>
      <ComposerControl data-testid="effort-part">Auto</ComposerControl>
      <span data-guard />
    </SlubModelChip>,
  );
  const part = (id: string) =>
    getComputedStyle(screen.container.querySelector(`[data-testid="${id}"]`)!);
  expect(part("model-part").borderStartStartRadius).not.toBe("0px");
  expect(part("model-part").borderStartEndRadius).toBe("0px");
  expect(part("effort-part").borderEndEndRadius).not.toBe("0px");
  expect(part("effort-part").borderEndStartRadius).toBe("0px");
  // The model button hugs its icon instead of centring it in a wider box.
  expect(part("model-part").minWidth).toBe("0px");
});
