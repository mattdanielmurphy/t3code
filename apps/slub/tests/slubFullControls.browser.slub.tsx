import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { useSlubFullControls } from "~/slubFullControls";
import { render, stubGlobal } from "../../web/test/render";
import { SlubFullControlsSetting } from "../SlubFullControlsSetting";

const preference = "slub:full-controls";

function ControlsState() {
  const full = useSlubFullControls();
  return <output>{full ? "Full controls" : "Simplified controls"}</output>;
}

it("defaults Slub desktop to simplified controls and persists the Appearance switch", async () => {
  using _desktop = stubGlobal("desktopBridge", {
    getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentEnabled: () => false,
  });
  const previous = localStorage.getItem(preference);
  localStorage.removeItem(preference);
  try {
    const ui = (
      <>
        <SlubFullControlsSetting />
        <ControlsState />
      </>
    );
    {
      await using screen = await render(ui);
      await expect.element(screen.getByRole("status")).toHaveTextContent("Simplified controls");
      const toggle = screen.getByRole("switch", { name: "Show full controls" });
      await userEvent.click(toggle);
      await expect.element(screen.getByRole("status")).toHaveTextContent("Full controls");
    }
    await using reopened = await render(ui);
    await expect.element(reopened.getByRole("status")).toHaveTextContent("Full controls");
    await userEvent.click(reopened.getByRole("switch", { name: "Show full controls" }));
    await expect.element(reopened.getByRole("status")).toHaveTextContent("Simplified controls");
  } finally {
    if (previous === null) localStorage.removeItem(preference);
    else localStorage.setItem(preference, previous);
  }
});

it("keeps full controls in a regular browser", async () => {
  await using screen = await render(
    <>
      <SlubFullControlsSetting />
      <ControlsState />
    </>,
  );
  await expect.element(screen.getByRole("status")).toHaveTextContent("Full controls");
  await expect
    .element(screen.getByRole("switch", { name: "Show full controls" }))
    .not.toBeInTheDocument();
});
