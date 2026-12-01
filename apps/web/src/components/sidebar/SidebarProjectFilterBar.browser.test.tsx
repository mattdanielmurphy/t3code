import { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { SidebarProjectFilterBar } from "./SidebarProjectFilterBar";

it("opens the project picker and clears the active filter with the keyboard", async () => {
  const openPicker = vi.fn();
  function Filter() {
    const [filtered, setFiltered] = useState(true);
    return (
      <SidebarProjectFilterBar
        projects={
          filtered
            ? ["Alpha", "Beta", "Gamma"].map((name) => ({
                projectKey: name,
                displayName: name,
                environmentId: EnvironmentId.make("local"),
                workspaceRoot: `/projects/${name}`,
                title: name,
                faviconPath: null,
                projectIcon: {
                  kind: "monogram" as const,
                  text: name.slice(0, 1),
                  color: "blue" as const,
                },
              }))
            : []
        }
        onOpenPicker={openPicker}
        onClear={() => setFiltered(false)}
      />
    );
  }
  await using screen = await render(<Filter />);
  const picker = screen.getByRole("button", { name: "Projects: Alpha, Beta, Gamma" });
  await expect.element(picker).toBeVisible();
  expect(picker.element().textContent).toMatch(/Alpha, Beta\+1$/);
  await userEvent.click(picker);
  expect(openPicker).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect
    .element(screen.getByRole("button", { name: "Show all projects" }))
    .not.toBeInTheDocument();
});
