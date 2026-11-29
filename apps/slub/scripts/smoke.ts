// @effect-diagnostics nodeBuiltinImport:off -- Isolated, invisible Electron integration test.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";

import { repo, slub } from "./paths.ts";

const requireDesktop = NodeModule.createRequire(
  NodePath.resolve(repo, "apps/desktop/package.json"),
);
const { _electron } = requireDesktop(
  "playwright-core",
) as typeof import("../../desktop/node_modules/playwright-core");
const t3Home = NodePath.resolve(slub, `tmp/smoke-home-${Date.now()}`);
await NodeFSP.mkdir(t3Home, { recursive: true });
const env = Object.fromEntries(
  Object.entries({
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: NodePath.resolve(slub, "tmp"),
    T3CODE_HOME: t3Home,
    T3CODE_DISABLE_AUTO_UPDATE: "1",
  }).filter((entry): entry is [string, string] => entry[1] !== undefined),
);
const app = await _electron.launch({
  executablePath: requireDesktop("electron") as string,
  args: [NodePath.resolve(slub, "scripts/smoke-entry.cjs")],
  env: Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  ),
  timeout: 60_000,
});
try {
  const page = await app.firstWindow();
  page.on("pageerror", (error) => console.error("Renderer error:", error.message));
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => document.body.innerText.length > 40, { timeout: 60_000 });
  await page.waitForFunction(() => localStorage.getItem("t3code:voice-audio-grant:v1") !== null, {
    timeout: 30_000,
  });
  console.log("TITLE", await page.title());
  console.log("BODY", (await page.locator("body").innerText()).slice(0, 2200));
  console.log(
    "APPLE",
    await page.evaluate(async () => ({
      locales: (await window.desktopBridge?.appleSpeech?.supportedLocales())?.length ?? 0,
      choice: localStorage.getItem("t3code:voice-audio-grant:v1"),
    })),
  );
  await page.getByRole("button", { name: "Start without an agent", exact: true }).click();
  await page
    .getByRole("button", { name: /settings/i })
    .first()
    .waitFor({ timeout: 30_000 });
  console.log("APP", (await page.locator("body").innerText()).slice(0, 2000));
  const theme = await page.evaluate(() => localStorage.getItem("t3code:theme"));
  if (theme !== "slub") throw new Error(`Slub theme was not picked on first launch: ${theme}`);
  await page.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-first-paint.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-app-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
  await page.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-app.png") });
  // The desktop app routes through the URL hash.
  await page.evaluate(() => {
    window.location.hash = "/settings/keybindings";
  });
  const dictation = page.getByRole("button", {
    name: /^Edit shortcut for Composer: Start or Finish Dictation:/,
  });
  const diff = page.getByRole("button", { name: /^Edit shortcut for Diff: Toggle:/ });
  const dictationLabel = await dictation.getAttribute("aria-label");
  const diffLabel = await diff.getAttribute("aria-label");
  if (!dictationLabel?.includes("D") || /Shift|⇧/.test(dictationLabel))
    throw new Error(`Wrong dictation shortcut: ${dictationLabel}`);
  if (!diffLabel?.includes("D") || !/Shift|⇧/.test(diffLabel))
    throw new Error(`Wrong diff shortcut: ${diffLabel}`);
  console.log("SHORTCUTS", { dictationLabel, diffLabel });
  await page.screenshot({ path: NodePath.resolve(slub, "tmp/smoke.png") });
} catch (error) {
  // Keep the last frame so a failed run can be diagnosed without a visible window.
  const page = app.windows()[0];
  console.error("URL at failure", page?.url());
  await page
    ?.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-failure.png") })
    .catch(() => undefined);
  throw error;
} finally {
  await app.close();
}
