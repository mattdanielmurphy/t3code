import { createMemoryHistory } from "@tanstack/react-router";
import { type DesignRound } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { removeLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  assistantItem,
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { designRoundStorageKey } from "./chat/designRoundSubmission";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const insertText = (text: string) => cdp().send("Input.insertText", { text });

it("submits the latest design round through the composer and keeps answers on failure", async () => {
  await page.viewport(1050, 800);
  const history = threadWithHistory("design-answers", 1);
  const option = (title: string) => ({
    title,
    description: title,
    page: { attachmentId: title, title, height: 120 },
  });
  const steps = ["Layout", "Color"].map((key) => ({
    key,
    question: key,
    revision: "first",
    X: option("Clean"),
    Y: option("Bold"),
  }));
  const roundItem = (title: string, ordinal: number, roundSteps: DesignRound["steps"]) => {
    const { type: _type, ...item } = assistantItem(
      history.id,
      history.runs[0]!.id,
      title,
      ordinal,
      "",
    );
    return {
      ...item,
      type: "dynamic_tool" as const,
      toolName: "mcp__t3-code__design_round",
      input: {},
      output: {
        structuredContent: {
          htmlRender: { ...roundSteps[0]!.X.page, designRound: { title, steps: roundSteps } },
        },
        content: [],
      },
    };
  };
  const thread = {
    ...history,
    items: [
      ...history.items.slice(0, 1),
      roundItem("Old options", 1, steps.slice(0, 1)),
      roundItem("New options", 2, steps),
    ],
  };
  // An older round abandoned with an unsent pick, as saved by an earlier session.
  const abandoned = { title: "Old options", steps: steps.slice(0, 1) };
  const abandonedKey = designRoundStorageKey(ENVIRONMENT_ID, thread.id, abandoned);
  setLocalStorageItem(
    abandonedKey,
    { source: JSON.stringify(abandoned), round: abandoned, answers: { "Layout:first": "X" } },
    Schema.Unknown,
  );
  using _abandoned = { [Symbol.dispose]: () => removeLocalStorageItem(abandonedKey) };
  let rejectNextSend = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch" && rejectNextSend,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const old = page.getByRole("region", { name: "Old options" });
  const latest = page.getByRole("region", { name: "New options" });
  const toggle = page.getByRole("switch", { name: /^Submit answers/ });
  const hint = latest.getByText("Answers go with your next message.");
  const editor = page.getByTestId("composer-editor");
  const send = page.getByRole("button", { name: "Submit message", exact: true });
  const sentTexts = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch" ? [command.text] : [],
    );
  const submit = async (text: string) => {
    await userEvent.click(editor);
    if (text) await insertText(text);
    await expect.element(send).toBeEnabled();
    await userEvent.keyboard("{Enter}");
  };
  const addOld = old.getByRole("button", { name: "Add to next message", exact: true });
  await expect.element(addOld).toBeVisible();
  await expect.element(toggle).not.toBeInTheDocument();

  await userEvent.click(latest.getByRole("button", { name: "Pick X", exact: true }));
  await expect.element(toggle).toBeChecked();
  await expect.element(toggle).toHaveAccessibleName("Submit answers · 1 of 2");
  await expect.element(send).toBeEnabled();
  await userEvent.click(toggle);
  await expect.element(latest.getByText("Submit answers is off.")).toBeVisible();

  await submit("Plain text");
  await expect.poll(sentTexts, { timeout: 4_000 }).toEqual(["Plain text"]);
  await expect.element(toggle).not.toBeChecked();

  await userEvent.click(latest.getByRole("button", { name: "Pick Y", exact: true }).first());
  await expect.element(toggle).toBeChecked();
  rejectNextSend = true;
  await submit("Use this");
  const partial =
    "## Answers\n\nDesign round: New options\n- Layout · Layout: Y · Bold\nNot answered yet: Color";
  await expect
    .poll(sentTexts, { timeout: 4_000 })
    .toEqual(["Plain text", `Use this\n\n${partial}`]);
  await rejectPendingCommand("Design send failed.");
  rejectNextSend = false;
  await expect.element(editor).toHaveTextContent("Use this");
  await expect.element(toggle).toBeChecked();
  await expect.element(hint).toBeVisible();

  await userEvent.fill(editor, "");
  await expect.element(editor).not.toHaveTextContent("Use this");
  await expect.element(send).toBeEnabled();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(sentTexts, { timeout: 4_000 })
    .toEqual(["Plain text", `Use this\n\n${partial}`, partial]);
  await expect.element(toggle).not.toBeInTheDocument();
  await expect.element(hint).not.toBeInTheDocument();
  await expect.element(latest.getByText("Picked", { exact: true })).toBeVisible();

  await userEvent.click(latest.getByRole("button", { name: "Pick X", exact: true }).last());
  await expect.element(toggle).toBeChecked();
  await expect.element(toggle).toHaveAccessibleName("Submit answers");
  await submit("Try both");
  await expect
    .poll(sentTexts, { timeout: 4_000 })
    .toEqual([
      "Plain text",
      `Use this\n\n${partial}`,
      partial,
      "Try both\n\n## Answers\n\nDesign round: New options\n- Color · Color: X · Clean",
    ]);
  await expect.element(toggle).not.toBeInTheDocument();

  // The abandoned round goes only when asked for.
  await userEvent.click(addOld);
  await expect.element(toggle).toBeChecked();
  await expect.element(toggle).toHaveAccessibleName("Submit answers");
  await expect.element(old.getByText("Answers go with your next message.")).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => sentTexts().at(-1), { timeout: 4_000 })
    .toBe("## Answers\n\nDesign round: Old options\n- Layout · Layout: X · Clean");
  await expect.element(toggle).not.toBeInTheDocument();
});
