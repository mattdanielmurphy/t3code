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

it("keeps plain picks local, sends right-click comments immediately, and sends all answers at the end", async () => {
  localStorage.clear();
  const onSend = vi.fn(async (_text: string) => {});
  await using screen = await render(
    <div>
      <DesignRoundCard
        round={round("Comments")}
        environmentId={EnvironmentId.make("test")}
        onSend={onSend}
      />
      <textarea aria-label="Message" />
    </div>,
  );
  await userEvent.fill(screen.getByRole("textbox", { name: "Message" }), "Still typing");
  await userEvent.click(screen.getByRole("button", { name: "Choose X", exact: true }));
  expect(onSend).not.toHaveBeenCalled();
  await expect.element(screen.getByText("Step 1 · Layout: X")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Choose Y", exact: true }), {
    button: "right",
  });
  await userEvent.fill(screen.getByRole("textbox", { name: "Comment on Y" }), "Use a warmer color");
  await userEvent.click(screen.getByRole("button", { name: "Send comment" }));
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.calls[0]?.[0]).toContain("Use a warmer color");
  await userEvent.click(screen.getByRole("button", { name: "Choose X", exact: true }));
  expect(onSend).toHaveBeenCalledTimes(2);
  expect(onSend.mock.calls[1]?.[0]).toContain("## Answers");
  expect(onSend.mock.calls[1]?.[0]).toContain("Color: Y");
  await expect
    .element(screen.getByRole("textbox", { name: "Message" }))
    .toHaveValue("Still typing");
});

it("sends both, neither and uncertain choices immediately without blocking the reply field", async () => {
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
  expect(onSend.mock.calls[0]?.[0]).toContain("Layout: Like both");
  await userEvent.click(screen.getByRole("button", { name: "Like neither", exact: true }));
  expect(onSend.mock.calls[1]?.[0]).toContain("Color: Like neither");
  await userEvent.click(screen.getByRole("button", { name: "Not sure", exact: true }));
  expect(onSend.mock.calls[2]?.[0]).toContain("## Answers");
  expect(onSend.mock.calls[2]?.[0]).toContain("Spacing: Not sure");
  expect(onSend).toHaveBeenCalledTimes(3);
});
