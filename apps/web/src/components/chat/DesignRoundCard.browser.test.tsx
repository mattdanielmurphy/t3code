import { EnvironmentId, type AssetResource, type DesignRound } from "@t3tools/contracts";
import { HTML_RENDER_COLUMN_WIDTH, injectHtmlRenderBootstrap } from "@t3tools/shared/htmlRender";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";

vi.mock(import("~/assets/longLivedAssetUrls"), () => ({
  useLongLivedAssetUrl: (_environmentId: EnvironmentId | null, resource: AssetResource) => ({
    _tag: "Success",
    url:
      resource._tag !== "attachment"
        ? "about:blank"
        : resource.attachmentId === "responsive-mockup"
          ? responsiveMockup
          : resource.attachmentId === "image-mockup"
            ? imageMockup()
            : resource.attachmentId.startsWith("page:")
              ? `data:text/html,${encodeURIComponent(`<p>${resource.attachmentId}</p>`)}`
              : "about:blank",
    expiresAt: Number.MAX_SAFE_INTEGER,
  }),
}));

import { DesignRoundCard } from "./DesignRoundCard";
import { designRoundStorageKey, readDesignRoundSubmission } from "./designRoundSubmission";

const environmentId = EnvironmentId.make("test");
const pendingText = (design: DesignRound) =>
  readDesignRoundSubmission(designRoundStorageKey(environmentId, undefined, design), design)
    ?.text ?? "";

const responsiveMockup = `data:text/html,${encodeURIComponent(`
  <!doctype html>
  <style>
    body { margin: 0; height: 420px; }
    main { display: grid; grid-template-columns: 1fr 1fr; }
    section { padding: 100px 24px 40px; }
    @media (max-width: 700px) { main { grid-template-columns: 1fr; } }
  </style>
  <main><section>Library</section><section><div id="lyrics">Current lyric</div></section></main>
  <script>
    function report() {
      const { x, y, width, height } = document.querySelector("#lyrics").getBoundingClientRect();
      parent.postMessage({ type: "mockup-geometry", viewport: [innerWidth, innerHeight], x, y, width, height }, "*");
      parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 420 } }, "*");
    }
    addEventListener("load", report);
    addEventListener("resize", report);
  </script>
`)}`;

function imageMockup() {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 240;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#17304c";
  context.fillRect(0, 0, 400, 240);
  context.fillStyle = "white";
  context.fillRect(100, 60, 200, 120);
  const html = injectHtmlRenderBootstrap(
    `<img alt="Dummy tile" style="display:block;width:100%;height:100px" src="${canvas.toDataURL()}">`,
  );
  return `data:text/html,${encodeURIComponent(html)}`;
}

async function dragCanvas(
  canvas: ReturnType<typeof page.getByRole>,
  start: { x: number; y: number },
  end: { x: number; y: number },
) {
  await userEvent.hover(canvas, { position: start, force: true });
  await commands.pointerDown();
  try {
    await userEvent.hover(canvas, { position: end, force: true });
  } finally {
    await commands.pointerUp();
  }
}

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

it("keeps picks and notes on the card and points to the composer", async () => {
  localStorage.clear();
  const design = round("Comments");
  await using screen = await render(
    <div style={{ width: 360 }}>
      <DesignRoundCard round={design} environmentId={environmentId} />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }));
  await expect.element(screen.getByText("Picked")).toBeVisible();
  await expect.element(screen.getByText("Step 2 · Color")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Comment · Y", exact: true }).last());
  await userEvent.fill(screen.getByRole("textbox", { name: "Comment on Y" }), "Use a warmer color");
  await userEvent.keyboard("{Enter}");
  const hint = screen.getByText("Answers go with your next message.");
  await expect.element(hint).toBeVisible();
  const line = document.createRange();
  line.selectNodeContents(hint.element());
  expect(line.getClientRects()).toHaveLength(1);
  await expect.element(screen.getByText("1 notes go with your answers")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Send (answers|changes)$/ }))
    .not.toBeInTheDocument();
  expect(pendingText(design)).toContain("Color · Color: Comment on Y · Second: Use a warmer color");

  // Enter saves a comment too; an empty one stays open, and Escape keeps the words for next time.
  await userEvent.click(screen.getByRole("button", { name: "Comment · X", exact: true }).last());
  const field = screen.getByRole("textbox", { name: "Comment on X" });
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toBeVisible();
  await userEvent.keyboard("Too plain{Escape}");
  await expect.element(field).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Comment · X", exact: true }).last());
  await expect
    .poll(() => {
      const element = field.element();
      return element instanceof HTMLTextAreaElement ? element.value : element.textContent;
    })
    .toBe("Too plain");
  await userEvent.keyboard(" for me{Shift>}{Enter}{/Shift}really  {Enter}");
  await expect.element(field).not.toBeInTheDocument();
  await expect.element(screen.getByText("2 notes go with your answers")).toBeVisible();
  expect(pendingText(design)).toMatch(/Comment on X · First: Too plain for me\n[Rr]eally\n/);
});

it("keeps the mockup and its comment box aligned through expansion, zoom and fit", async () => {
  localStorage.clear();
  await page.viewport(1280, 800);
  const geometry = new Map<
    MessageEventSource,
    { viewport: number[]; x: number; y: number; width: number; height: number }
  >();
  const listener = new AbortController();
  window.addEventListener(
    "message",
    (event) => {
      if (event.source && event.data?.type === "mockup-geometry") {
        geometry.set(event.source, event.data);
      }
    },
    { signal: listener.signal },
  );
  try {
    const full = round("Zoom");
    const step = full.steps[0]!;
    const design = {
      ...full,
      steps: [
        { ...step, X: { ...step.X, page: { ...step.X.page, attachmentId: "responsive-mockup" } } },
      ],
    };
    await using screen = await render(
      <div style={{ width: 360 }}>
        <DesignRoundCard round={design} environmentId={environmentId} />
      </div>,
    );
    const inline = document.querySelector<HTMLIFrameElement>('iframe[title="First"]')!;
    const readGeometry = (frame: HTMLIFrameElement) => geometry.get(frame.contentWindow!);
    await expect
      .poll(() => readGeometry(inline)?.viewport)
      .toEqual([HTML_RENDER_COLUMN_WIDTH, 420]);
    const lyric = readGeometry(inline)!;
    const rect = () => inline.getBoundingClientRect();
    const inlineScale = rect().width / HTML_RENDER_COLUMN_WIDTH;
    await userEvent.click(screen.getByRole("button", { name: "Mark up · X" }));
    const markup = screen.getByRole("img", { name: "Draw a box" });
    await userEvent.hover(markup, {
      position: { x: lyric.x * inlineScale, y: lyric.y * inlineScale },
    });
    await commands.pointerDown();
    try {
      await userEvent.hover(markup, {
        position: {
          x: (lyric.x + lyric.width) * inlineScale,
          y: (lyric.y + lyric.height) * inlineScale,
        },
      });
    } finally {
      await commands.pointerUp();
    }

    const zoom = screen.getByRole("button", { name: "Zoom X", exact: true });
    await userEvent.click(zoom, { position: { x: 10, y: 10 } });
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    await expect.poll(() => dialog.element().querySelector("iframe")).not.toBeNull();
    const expanded = dialog.element().querySelector("iframe")!;
    const viewport = dialog.getByRole("region", { name: "Design canvas" });
    const checkAlignment = async () => {
      await expect.poll(() => readGeometry(expanded)).toEqual(lyric);
      const frame = expanded.getBoundingClientRect();
      const box = dialog.element().querySelector("[data-design-region]")!.getBoundingClientRect();
      const scale = frame.width / HTML_RENDER_COLUMN_WIDTH;
      expect(frame.height).toBeCloseTo(420 * scale, 0);
      // Playwright pointer coordinates are integer CSS pixels at inline scale.
      expect(Math.abs(box.left - frame.left - lyric.x * scale)).toBeLessThan(5);
      expect(Math.abs(box.top - frame.top - lyric.y * scale)).toBeLessThan(5);
      expect(Math.abs(box.right - frame.left - (lyric.x + lyric.width) * scale)).toBeLessThan(5);
      expect(Math.abs(box.bottom - frame.top - (lyric.y + lyric.height) * scale)).toBeLessThan(5);
      return frame.width;
    };
    const fitWidth = await checkAlignment();
    expect(fitWidth).toBeGreaterThan(rect().width);
    expect(fitWidth).toBeCloseTo(viewport.element().getBoundingClientRect().width, 0);
    await userEvent.click(dialog.getByRole("button", { name: "Zoom in" }));
    expect(await checkAlignment()).toBeCloseTo(fitWidth * 1.25, 0);
    await page.viewport(600, 390);
    await userEvent.click(dialog.getByRole("button", { name: "Reset zoom" }));
    const smallerFit = await checkAlignment();
    expect(smallerFit).toBeLessThan(fitWidth);
    expect(expanded.getBoundingClientRect().height).toBeLessThanOrEqual(
      viewport.element().getBoundingClientRect().height + 0.5,
    );
    await userEvent.click(dialog.getByRole("button", { name: "Zoom out" }));
    expect(await checkAlignment()).toBeCloseTo(smallerFit * 0.8, 0);

    await userEvent.click(dialog.getByRole("button", { name: /^Comment/ }));
    const comment = dialog.getByRole("textbox", { name: "Comment on X" });
    await expect.element(comment).toHaveFocus();
    await userEvent.keyboard("Adjust this lyric{Enter}");
    await expect.element(viewport).toHaveFocus();
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(zoom).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }));
    const sent = pendingText(design);
    expect(sent).toContain("Adjust this lyric");
    const anchor = JSON.parse(
      sent.match(/Box \(fractions of the option\): (\{[^\n]+\})/)?.[1] ?? "{}",
    );
    expect(anchor.x).toBeCloseTo(lyric.x / HTML_RENDER_COLUMN_WIDTH, 2);
    expect(anchor.y).toBeCloseTo(lyric.y / 420, 2);
    expect(anchor.width).toBeCloseTo(lyric.width / HTML_RENDER_COLUMN_WIDTH, 2);
    expect(anchor.height).toBeCloseTo(lyric.height / 420, 2);
  } finally {
    listener.abort();
  }
});

it("uses the full overlay to pinch, pan and comment on a raster tile", async () => {
  localStorage.clear();
  await page.viewport(1024, 640);
  const full = round("Raster");
  const step = full.steps[0]!;
  const design = {
    ...full,
    steps: [{ ...step, X: { ...step.X, page: { ...step.X.page, attachmentId: "image-mockup" } } }],
  };
  await using screen = await render(
    <DesignRoundCard round={design} environmentId={environmentId} />,
  );
  const opener = screen.getByRole("button", { name: "Zoom X", exact: true });
  await userEvent.click(opener, { position: { x: 12, y: 12 } });
  const dialog = page.getByRole("dialog", { name: "Expanded First preview" });
  const viewport = dialog.getByRole("region", { name: "Design canvas" });
  await expect.element(viewport).toHaveFocus();
  await userEvent.keyboard("v");
  await expect.element(dialog.getByRole("button", { name: "Select", pressed: true })).toBeVisible();
  await expect.poll(() => dialog.element().querySelector("iframe")).not.toBeNull();
  const frame = dialog.element().querySelector("iframe")!;
  // A trusted Playwright click inside the sandbox opens the dummy image tile.
  const bounds = viewport.element().getBoundingClientRect();
  const frameBox = frame.getBoundingClientRect();
  const tile = { x: frameBox.left + 20 - bounds.left, y: frameBox.top + 20 - bounds.top };
  await dragCanvas(viewport, tile, tile);
  const image = dialog.getByRole("img", { name: "Dummy tile" });
  await expect.element(image).toBeVisible();
  await expect.element(viewport).toHaveFocus();

  const box = () => image.element().getBoundingClientRect();
  const initial = box();
  expect(initial.width / initial.height).toBeCloseTo(400 / 240, 3);
  expect(initial.width).toBeGreaterThan(bounds.width * 0.9);
  const point = (rect: DOMRect, x: number, y: number) => ({
    x: rect.left + (x * rect.width) / 400,
    y: rect.top + (y * rect.height) / 240,
  });
  const target = point(initial, 120, 90);
  const browserScale = window.visualViewport?.scale;
  const wheel = (init: WheelEventInit) =>
    viewport.element().dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: target.x,
        clientY: target.y,
        ...init,
      }),
    );
  // Emulates Chromium's trackpad pinch wheel signal. Cancellation keeps it within the viewer.
  expect(wheel({ ctrlKey: true, deltaY: -32 })).toBe(false);
  await expect.poll(() => box().width).toBeGreaterThan(initial.width * 1.3);
  expect(point(box(), 120, 90).x).toBeCloseTo(target.x, 0);
  expect(point(box(), 120, 90).y).toBeCloseTo(target.y, 0);
  expect(window.visualViewport?.scale).toBe(browserScale);
  const zoomed = box();
  expect(wheel({ deltaX: 24, deltaY: -19 })).toBe(false);
  await expect.poll(() => box().left).toBeCloseTo(zoomed.left - 24, 0);
  expect(box().top).toBeCloseTo(zoomed.top + 19, 0);

  const locate = (x: number, y: number) => {
    const pos = point(box(), x, y);
    return { x: pos.x - bounds.left, y: pos.y - bounds.top };
  };
  await userEvent.keyboard("r");
  await dragCanvas(viewport, locate(100, 60), locate(205, 130));
  const annotation = () => dialog.element().querySelector("[data-design-region]")!;
  expect(Number(annotation().getAttribute("x"))).toBeCloseTo(100, 0);
  expect(Number(annotation().getAttribute("y"))).toBeCloseTo(60, 0);
  await userEvent.keyboard("{Space>}");
  await dragCanvas(viewport, locate(130, 90), locate(145, 104));
  await userEvent.keyboard("{/Space}0");
  await expect.poll(() => box().width).toBeCloseTo(initial.width, 0);
  const outline = annotation().getBoundingClientRect();
  expect(outline.left).toBeCloseTo(point(box(), 100, 60).x, 0);
  expect(outline.top).toBeCloseTo(point(box(), 100, 60).y, 0);
  await userEvent.keyboard("d");
  await expect.element(dialog.getByRole("button", { name: "Draw", pressed: true })).toBeVisible();
  await dragCanvas(viewport, locate(260, 145), locate(300, 180));
  const countPaths = () =>
    image.element().closest("[data-design-canvas]")!.querySelectorAll("path").length;
  expect(countPaths()).toBe(1);
  await userEvent.keyboard("e");
  await expect.element(dialog.getByRole("button", { name: "Erase", pressed: true })).toBeVisible();
  await dragCanvas(viewport, locate(280, 165), locate(280, 165));
  expect(countPaths()).toBe(0);

  await userEvent.click(dialog.getByRole("button", { name: "Comment (1)", exact: true }));
  const comment = dialog.getByRole("textbox", { name: "Comment on X" });
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("red");
  await expect.element(dialog.getByRole("button", { name: "Erase", pressed: true })).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(viewport).toHaveFocus();
  expect(pendingText(design)).toMatch(
    /[Rr]ed\nImage 1 \("Dummy tile"\), 400 × 240 px\nBox \(image pixels\)/,
  );
  await userEvent.click(dialog.getByRole("button", { name: "Close", exact: true }));
  await expect.element(opener).toHaveFocus();
});

it("gives each preview the full lane when the comparison is constrained", async () => {
  localStorage.clear();
  await using screen = await render(
    <div data-testid="lane" style={{ width: 640 }}>
      <DesignRoundCard round={round("Viewport")} environmentId={environmentId} />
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

it("keeps both, neither and uncertain choices in the pending answers", async () => {
  localStorage.clear();
  const design = round("Alternatives");
  await using screen = await render(
    <DesignRoundCard round={design} environmentId={environmentId} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Like both", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: "Like neither", exact: true }).last());
  await userEvent.click(screen.getByRole("button", { name: "Not sure", exact: true }).last());
  expect(pendingText(design)).toContain("Layout · Layout: Like both");
  expect(pendingText(design)).toContain("Color · Color: Like neither");
  expect(pendingText(design)).toContain("Spacing · Spacing: Not sure");
});

it("draws the next step on the option picked in the step it is built on", async () => {
  localStorage.clear();
  const option = (title: string, page: string) => ({
    title,
    description: `Preview ${title}`,
    page: { attachmentId: `page:${page}`, title, height: 200 },
  });
  // The real round: later steps showed the headword, drawn before anything was picked.
  const design: DesignRound = {
    title: "Built on",
    steps: [
      {
        key: "parts",
        revision: "initial",
        question: "How are the word parts drawn?",
        X: option("Stems", "stems"),
        Y: option("Brackets", "brackets"),
      },
      {
        key: "hint",
        revision: "initial",
        question: "Which words look clickable?",
        X: option("Clean", "clean-on-stems"),
        Y: option("Dotted", "dotted-on-stems"),
        builtOn: {
          key: "parts",
          ifY: {
            X: option("Clean", "clean-on-brackets"),
            Y: option("Dotted", "dotted-on-brackets"),
          },
        },
      },
    ],
  };
  await using screen = await render(
    <div style={{ width: 1200 }}>
      <DesignRoundCard round={design} environmentId={environmentId} />
    </div>,
  );
  const shownPages = () =>
    Array.from(
      document.querySelectorAll("iframe"),
      (frame) => decodeURIComponent(frame.getAttribute("src") ?? "").match(/page:[\w-]+/)?.[0],
    );

  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }));
  await expect
    .poll(shownPages)
    .toEqual(["page:stems", "page:brackets", "page:clean-on-stems", "page:dotted-on-stems"]);

  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).first());
  await expect
    .poll(shownPages)
    .toEqual(["page:stems", "page:brackets", "page:clean-on-brackets", "page:dotted-on-brackets"]);
  await expect.element(screen.getByText("Drawn with your step 1 pick: Brackets")).toBeVisible();

  // Back to X: the next step must not keep the drawings it showed for Y.
  await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }).first());
  await expect
    .poll(shownPages)
    .toEqual(["page:stems", "page:brackets", "page:clean-on-stems", "page:dotted-on-stems"]);
  await expect.element(screen.getByText("Drawn with your step 1 pick: Stems")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).last());
  const sent = pendingText(design);
  expect(sent).toContain("- parts · How are the word parts drawn?: X · Stems\n");
  expect(sent).toContain(
    "- hint · Which words look clickable?: Y · Dotted (drawn on parts: X · Stems)",
  );

  // "Like both" keeps the drawings made on X and says so.
  await userEvent.click(screen.getByRole("button", { name: "Like both", exact: true }).first());
  await expect
    .poll(shownPages)
    .toEqual(["page:stems", "page:brackets", "page:clean-on-stems", "page:dotted-on-stems"]);
  await expect.element(screen.getByText("Drawn with step 1's X: Stems")).toBeVisible();

  // Changing the earlier pick resends the step drawn on it.
  await userEvent.click(screen.getByRole("button", { name: "Pick Y", exact: true }).first());
  const changes = pendingText(design);
  expect(changes).toContain("- parts · How are the word parts drawn?: Y · Brackets\n");
  expect(changes).toContain(
    "- hint · Which words look clickable?: Y · Dotted (drawn on parts: Y · Brackets)",
  );
});
