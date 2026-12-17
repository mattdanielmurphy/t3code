import { EnvironmentId, type AssetResource, type DesignRound } from "@t3tools/contracts";
import { HTML_RENDER_COLUMN_WIDTH } from "@t3tools/shared/htmlRender";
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
          : resource.attachmentId.startsWith("page:")
            ? `data:text/html,${encodeURIComponent(`<p>${resource.attachmentId}</p>`)}`
            : "about:blank",
    expiresAt: Number.MAX_SAFE_INTEGER,
  }),
}));

import { DesignRoundCard } from "./DesignRoundCard";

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
  expect(onSend.mock.calls[0]?.[0]).toContain(
    "Color · Color: Comment on Y · Second: Use a warmer color",
  );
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
    const design = round("Zoom");
    const step = design.steps[0]!;
    const onSend = vi.fn(async (_text: string) => {});
    await using screen = await render(
      <div style={{ width: 360 }}>
        <DesignRoundCard
          round={{
            ...design,
            steps: [
              {
                ...step,
                X: {
                  ...step.X,
                  page: { ...step.X.page, attachmentId: "responsive-mockup" },
                },
              },
            ],
          }}
          environmentId={EnvironmentId.make("test")}
          onSend={onSend}
        />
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
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    const expanded = dialog.element().querySelector("iframe")!;
    const checkAlignment = async () => {
      await expect.poll(() => readGeometry(expanded)).toEqual(lyric);
      const frame = expanded.getBoundingClientRect();
      const box = dialog
        .getByRole("img", { name: "Marked area" })
        .element()
        .getBoundingClientRect();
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
    await userEvent.click(dialog.getByRole("button", { name: "Zoom in" }));
    expect(await checkAlignment()).toBeCloseTo(fitWidth * 1.25, 0);
    await page.viewport(600, 390);
    await userEvent.click(dialog.getByRole("button", { name: "Reset zoom" }));
    const smallerFit = await checkAlignment();
    expect(smallerFit).toBeLessThan(fitWidth);
    expect(expanded.getBoundingClientRect().height).toBeLessThan(230);
    await userEvent.click(dialog.getByRole("button", { name: "Zoom out" }));
    expect(await checkAlignment()).toBeCloseTo(smallerFit * 0.75, 0);

    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Comment on X" }),
      "Adjust this lyric",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add comment" }));
    await userEvent.click(screen.getByRole("button", { name: "Pick X", exact: true }));
    await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
    const sent = onSend.mock.calls[0]?.[0] ?? "";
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

it("draws the next step on the option picked in the step it is built on", async () => {
  localStorage.clear();
  const onSend = vi.fn(async (_text: string) => {});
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
      <DesignRoundCard round={design} environmentId={EnvironmentId.make("test")} onSend={onSend} />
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
  await userEvent.click(screen.getByRole("button", { name: "Send answers" }));
  expect(onSend).toHaveBeenCalledOnce();
  const sent = onSend.mock.calls[0]?.[0] ?? "";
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
  await userEvent.click(screen.getByRole("button", { name: "Send changes" }));
  expect(onSend).toHaveBeenCalledTimes(2);
  const changes = onSend.mock.calls[1]?.[0] ?? "";
  expect(changes).toContain("- parts · How are the word parts drawn?: Y · Brackets\n");
  expect(changes).toContain(
    "- hint · Which words look clickable?: Y · Dotted (drawn on parts: Y · Brackets)",
  );
});
