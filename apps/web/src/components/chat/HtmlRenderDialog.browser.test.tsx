import { HTML_RENDER_DEFAULT_FONTS, htmlRenderTheme } from "@t3tools/shared/htmlRender";
import { T3_CODE_DARK_THEME_COLORS } from "@t3tools/shared/themePalettes";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

vi.mock(import("~/hooks/useHtmlRenderTheme"), async (original) => ({
  ...(await original()),
  useHtmlRenderTheme: () =>
    htmlRenderTheme(T3_CODE_DARK_THEME_COLORS, "dark", HTML_RENDER_DEFAULT_FONTS),
}));

import { HtmlRenderDialog } from "./HtmlRenderDialog";

const dialog = (
  <HtmlRenderDialog
    src="https://environment.test/page.html"
    htmlRender={{ attachmentId: "html", title: "Diagram", height: 400 }}
    onClose={() => {}}
  />
);

function frameAndCard() {
  const frame = document.querySelector<HTMLIFrameElement>('[role="dialog"] iframe')!;
  let card = frame.parentElement!;
  while (getComputedStyle(card).overflowY !== "auto") card = card.parentElement!;
  return { frame, card };
}

async function reportHeight(frame: HTMLIFrameElement, height: number) {
  await act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: frame.contentWindow,
        data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height } },
      }),
    );
  });
}

it("fits the frame to the page's height and scrolls only the card", async () => {
  await page.viewport(1280, 800);
  await using _screen = await render(dialog);
  const { frame, card } = frameAndCard();
  await reportHeight(frame, 300);
  expect(frame.getBoundingClientRect().height).toBe(300);
  expect(card.scrollHeight).toBe(card.clientHeight);
  await reportHeight(frame, 5000);
  expect(frame.getBoundingClientRect().height).toBe(5000);
  expect(card.clientHeight).toBeLessThan(800);
  expect(card.scrollHeight).toBeGreaterThan(card.clientHeight);
});

it("scales the same layout at each zoom step and keeps enlarged content reachable", async () => {
  await page.viewport(1280, 800);
  await using _screen = await render(dialog);
  const { frame, card } = frameAndCard();
  await reportHeight(frame, 423);
  const width = frame.clientWidth;
  const checkScale = (scale: number) => {
    expect(frame.clientWidth).toBe(width);
    expect(frame.getBoundingClientRect().width).toBeCloseTo(width * scale, 0);
    expect(frame.getBoundingClientRect().height).toBeCloseTo(423 * scale, 0);
  };
  expect(width).toBe(1144);
  checkScale(1);
  for (const scale of [0.75, 0.5, 0.25]) {
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    checkScale(scale);
    expect(card.scrollWidth).toBe(card.clientWidth);
    expect(frame.getBoundingClientRect().left + (width * scale) / 2).toBeCloseTo(640, 0);
  }
  await userEvent.click(page.getByRole("button", { name: "Reset zoom" }));
  checkScale(1);
  for (let step = 0; step < 4; step += 1) {
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
  }
  checkScale(2);
  expect(card.scrollWidth).toBeGreaterThan(card.clientWidth);
  const bounds = frame.getBoundingClientRect();
  expect(bounds.left + bounds.width / 2).toBeCloseTo(640, 0);
  card.scrollLeft = 0;
  expect(frame.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    card.getBoundingClientRect().left,
  );
});

it("centers a capped graphic and its controls without scrolling through empty margins", async () => {
  await page.viewport(1280, 800);
  await using _screen = await render(
    <HtmlRenderDialog
      src="https://environment.test/graphic.html"
      htmlRender={{
        attachmentId: "graphic",
        title: "Adjustable graphic",
        height: 246,
        heights: [
          [320, 228],
          [375, 246],
          [430, 246],
          [520, 246],
          [640, 246],
          [728, 246],
          [860, 246],
          [1000, 246],
          [1144, 246],
        ],
      }}
      onClose={() => {}}
    />,
  );
  const { frame, card } = frameAndCard();
  const check = (zoom: number) => {
    const bounds = frame.getBoundingClientRect();
    expect(bounds.left + bounds.width / 2).toBeCloseTo(640, 0);
    expect(bounds.height).toBeCloseTo(246 * zoom, 0);
    expect(card.scrollWidth).toBe(card.clientWidth);
  };
  check(1);
  for (const zoom of [1.25, 1.5, 1.75, 2]) {
    await userEvent.click(page.getByRole("button", { name: "Zoom in" }));
    check(zoom);
  }
  await userEvent.click(page.getByRole("button", { name: "Reset zoom" }));
  check(1);
});
