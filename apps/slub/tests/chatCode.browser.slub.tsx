import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import ChatMarkdown from "../../web/src/components/ChatMarkdown";
import "../../web/src/index.css";

it("copies inline code with a keyboard reachable overlay without changing its width", async () => {
  await using screen = await render(
    <ChatMarkdown cwd="/project" text={"Use `hello world` here."} />,
  );
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const code = screen.container.querySelector("code")!;
  const button = screen.getByRole("button", { name: "Copy code" });
  const width = code.getBoundingClientRect().width;
  expect(getComputedStyle(button.element().parentElement!).opacity).toBe("0");
  await userEvent.hover(code);
  expect(code.getBoundingClientRect().width).toBe(width);
  await userEvent.unhover(code);
  (button.element() as HTMLElement).focus();
  expect(getComputedStyle(button.element().parentElement!).opacity).toBe("1");
  await userEvent.keyboard("{Enter}");
  expect(write).toHaveBeenCalledWith("hello world");
});

it.each([false, true])("runs commands on their own line with lineBreaks=%s", async (lineBreaks) => {
  const openCommand = "open https://example.org/";
  const run = vi.fn();
  await using screen = await render(
    <ChatMarkdown
      cwd="/project"
      lineBreaks={lineBreaks}
      text={`\`git status\`\n\nUse \`git diff\` here.\n\nFable built the UI and animation.\n\`${openCommand}\`\nSee the result above.\n\n\`a value\`\n\n\`bumblebee "hello there"\``}
      onRunShellCommand={run}
    />,
  );
  const blocks = screen.container.querySelectorAll("[data-codeblock-line]");
  expect(blocks).toHaveLength(3);
  for (const block of blocks) {
    await userEvent.click(
      block.querySelector<HTMLButtonElement>("button[aria-label='Run in terminal']")!,
    );
  }
  expect(run.mock.calls).toEqual([["git status"], [openCommand], ['bumblebee "hello there"']]);
  expect(screen.container.querySelectorAll("p code")).toHaveLength(2);
});

it("runs inline code inside prose without requiring recognizable commands", async () => {
  const snippets = ["open https://example.org/", "my-custom-tool", "a value"];
  const run = vi.fn();
  await using screen = await render(
    <ChatMarkdown
      cwd="/project"
      text={snippets.map((snippet) => `Try it · \`${snippet}\``).join("\n\n")}
      onRunShellCommand={run}
    />,
  );
  const runButtons = screen.getByRole("button", { name: "Run in terminal" });
  for (const [index, snippet] of snippets.entries()) {
    const code = screen.getByText(snippet, { exact: true }).element();
    const button = runButtons.nth(index).element();
    expect(code.tagName).toBe("CODE");
    expect(getComputedStyle(button.parentElement!).opacity).toBe("0");
    await userEvent.hover(code);
    expect(getComputedStyle(button.parentElement!).opacity).toBe("1");
    await userEvent.click(runButtons.nth(index));
  }
  expect(run.mock.calls).toEqual(snippets.map((snippet) => [snippet]));
});

it.each(["inline", "block", "partial", "mixed"])(
  "copies %s selections with the right code markers",
  async (kind) => {
    await using screen = await render(
      <ChatMarkdown
        cwd="/project"
        text={"Before `hello world` after.\n\n```js\nconst a = 1;\nconst b = 2;\n```"}
      />,
    );
    await vi.waitFor(() =>
      expect(
        screen.container.querySelector(".chat-markdown-shiki pre code")?.textContent,
      ).toContain("const b = 2;"),
    );
    const inline = screen.container.querySelector("p code")!;
    const block = screen.container.querySelector(".chat-markdown-shiki pre code")!;
    const range = document.createRange();
    if (kind === "inline") range.selectNode(inline);
    else if (kind === "block") range.selectNode(block.closest("pre")!);
    else if (kind === "partial") {
      range.setStart(inline.firstChild!, 1);
      range.setEnd(inline.firstChild!, 5);
    } else range.selectNodeContents(screen.container.querySelector("p")!);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      expect(selection.toString()).not.toBe("");
      const clipboardData = new DataTransfer();
      (kind === "block" ? block : inline).dispatchEvent(
        new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }),
      );
      const expected =
        kind === "inline"
          ? "hello world"
          : kind === "partial"
            ? "ello"
            : kind === "mixed"
              ? "Before `hello world` after."
              : "const a = 1;\nconst b = 2;";
      expect(clipboardData.getData("text/plain")).toBe(expected);
    } finally {
      selection.removeAllRanges();
    }
  },
);
