import { EnvironmentId, type DesignRound } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";

vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: () => ({
    _tag: "Success",
    url: "about:blank",
    expiresAt: Number.MAX_SAFE_INTEGER,
  }),
}));

import { DesignRoundCard } from "./DesignRoundCard";

function round(title: string): DesignRound {
  const option = (label: string) => ({
    title: label,
    description: `Preview ${label}`,
    page: { attachmentId: label, title: label, height: 200 },
  });
  return {
    title,
    steps: ["Layout", "Color", "Spacing"].map((question) => ({
      key: question,
      revision: "initial",
      question,
      X: option("First"),
      Y: option("Second"),
    })),
  };
}

it("keeps picks and comments local until Send, then sends only changes", async () => {
  localStorage.clear();
  const onSend = vi.fn(async (_text: string) => {});
  await using screen = await render(
    <div style={{ width: 1200 }}>
      <DesignRoundCard
        round={round("Comments")}
        environmentId={EnvironmentId.make("test")}
        onSend={onSend}
      />
      <textarea aria-label="Message" />
    </div>,
  );
  await userEvent.fill(screen.getByRole("textbox", { name: "Message" }), "Still typing");
  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }));
  await expect.element(screen.getByText("Picked")).toBeVisible();
  await expect.element(screen.getByText("Step 2 · Color")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Comment · Y", exact: true }).last());
  await userEvent.fill(screen.getByRole("textbox", { name: "Comment on Y" }), "Use a warmer color");
  await userEvent.click(screen.getByRole("button", { name: "Add comment" }));
  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).last());
  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }).last());
  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).first());
  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }).first());
  expect(onSend).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.calls[0]?.[0]).toContain("## Answers");
  expect(onSend.mock.calls[0]?.[0]).toContain("Color · Color: Y");
  expect(onSend.mock.calls[0]?.[0]).toContain("Color · Color: Comment on Y: Use a warmer color");
  await expect
    .element(screen.getByRole("button", { name: "Send changes" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).first());
  expect(onSend).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Send changes" }));
  expect(onSend).toHaveBeenCalledTimes(2);
  expect(onSend.mock.calls[1]?.[0]).toContain("## Changed answers");
  expect(onSend.mock.calls[1]?.[0]).toContain("Layout · Layout: Y");
  expect(onSend.mock.calls[1]?.[0]).not.toContain("Color · Color");
  await expect
    .element(screen.getByRole("textbox", { name: "Message" }))
    .toHaveValue("Still typing");
});

it("zooms when the option is clicked", async () => {
  localStorage.clear();
  await using screen = await render(
    <DesignRoundCard round={round("Zoom")} environmentId={EnvironmentId.make("test")} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Zoom X", exact: true }));
  await expect.element(screen.getByRole("dialog")).toBeVisible();
});

it("gives each preview the full lane when the comparison is constrained", async () => {
  localStorage.clear();
  await using screen = await render(
    <div data-testid="lane" style={{ width: 640 }}>
      <DesignRoundCard round={round("Viewport")} environmentId={EnvironmentId.make("test")} />
    </div>,
  );
  const first = screen.getByRole("button", { name: "Zoom X" });
  const second = screen.getByRole("button", { name: "Zoom Y" });
  const box = (el: Element) => el.getBoundingClientRect();
  expect(box(first.element()).width).toBeGreaterThan(600);
  expect(box(second.element()).top).toBeGreaterThan(box(first.element()).bottom);

  (screen.getByTestId("lane").element() as HTMLElement).style.width = "1100px";
  await expect.poll(() => box(second.element()).left).toBeGreaterThan(box(first.element()).right);
  expect(box(second.element()).top).toBe(box(first.element()).top);
});

it("keeps both, neither and uncertain choices local until Send", async () => {
  localStorage.clear();
  const onSend = vi.fn(async (_text: string) => {});
  await using screen = await render(
    <DesignRoundCard
      round={round("Alternatives")}
      environmentId={EnvironmentId.make("test")}
      onSend={onSend}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Like both", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Like neither", exact: true }).last());
  await userEvent.click(screen.getByRole("button", { name: "Not sure", exact: true }).last());
  expect(onSend).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.calls[0]?.[0]).toContain("Layout · Layout: Like both");
  expect(onSend.mock.calls[0]?.[0]).toContain("Color · Color: Like neither");
  expect(onSend.mock.calls[0]?.[0]).toContain("Spacing · Spacing: Not sure");
});
