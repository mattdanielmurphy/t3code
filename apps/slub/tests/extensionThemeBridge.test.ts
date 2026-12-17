import { expect, it } from "vite-plus/test";
import { readThemeMessage } from "../extensionThemeBridge";

it("reports only theme and font variables, plus the dark class", () => {
  const style = new Map([
    ["--app-theme-canvas", " #fff "],
    ["--font-sans", "Inter"],
    ["--sidebar-width", "300px"],
  ]);
  const root = {
    style: Object.assign([...style.keys()], { getPropertyValue: (n: string) => style.get(n) }),
    classList: { contains: (c: string) => c === "dark" },
  } as unknown as HTMLElement;
  expect(readThemeMessage(root)).toEqual({
    source: "slub-code-theme",
    dark: true,
    vars: { "--app-theme-canvas": "#fff", "--font-sans": "Inter" },
    capabilities: ["settings", "live-tab"],
  });
});
