// @effect-diagnostics nodeBuiltinImport:off -- Isolated, invisible Electron integration test.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";

import { app as builtApp, repo, slub } from "./paths.ts";
import { checkBuiltBranding } from "./branding.ts";

checkBuiltBranding(builtApp);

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
    // Scratch rejects homes within Git worktrees. Keep this test home inside tmp without
    // letting Git discover the enclosing source checkout.
    GIT_CEILING_DIRECTORIES: NodePath.dirname(t3Home),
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
  const assertBranding = async () => {
    const visible = `${await page.title()}\n${await page.locator("body").innerText()}`;
    if (/T3 Code/.test(visible)) throw new Error("Upstream branding is visible in Slub");
    if ((await page.title()) !== "Slub Code") throw new Error("Slub window title is missing");
  };
  await assertBranding();
  const desktopIdentity = await app.evaluate(({ app, Menu }) => {
    const labels: string[] = [];
    function visit(menu: Electron.Menu | null) {
      for (const item of menu?.items ?? []) {
        labels.push(item.label);
        if (item.submenu) visit(item.submenu);
      }
    }
    visit(Menu.getApplicationMenu());
    return { name: app.getName(), labels };
  });
  if (JSON.stringify(desktopIdentity).includes("T3 Code"))
    throw new Error("Upstream branding remains in desktop identity or menus");
  console.log("DESKTOP BRANDING", desktopIdentity.name);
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
  // The Slub account sign-in prompt sits over first-run setup until skipped.
  const skipAccount = page.getByRole("button", { name: "Skip for now", exact: true });
  await page.addLocatorHandler(skipAccount, (button) => button.click(), { times: 1 });
  await page.getByRole("button", { name: "Start without an agent", exact: true }).click();
  await page
    .getByRole("button", { name: /settings/i })
    .first()
    .waitFor({ timeout: 30_000 });
  console.log("APP", (await page.locator("body").innerText()).slice(0, 2000));
  await assertBranding();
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
  await assertBranding();
  await page.screenshot({ path: NodePath.resolve(slub, "tmp/smoke.png") });

  // Use the production deep-link and preload path without showing or focusing an OS window.
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Bun smoke runner owns its host process.
  if (process.platform === "darwin") {
    const normalUrl = page.url();
    const mainWindow = await app.browserWindow(page);
    const before = await mainWindow.evaluate((window) => window.getBounds());
    const toggleLauncherComposer = () =>
      app.evaluate(({ app }) => {
        app.emit("open-url", { preventDefault: () => {} }, "slubcode://compose");
      });
    await toggleLauncherComposer();
    const launcherEditor = page.locator('[data-testid="composer-editor"]:focus');
    await launcherEditor.waitFor({ timeout: 15_000 });
    await page.waitForURL(/#\/draft\//);
    await page.keyboard.type("First keystrokes from the launcher");
    if (!(await launcherEditor.innerText()).includes("First keystrokes from the launcher")) {
      throw new Error("Launcher lost the first keystrokes");
    }
    const compact = await mainWindow.evaluate((window) => window.getBounds());
    if (compact.width > 900 || compact.height > 540) {
      throw new Error("Launcher did not resize the desktop window");
    }
    await page.keyboard.press("Escape");
    await page.waitForURL(normalUrl);
    const restored = await mainWindow.evaluate((window) => window.getBounds());
    if (JSON.stringify(restored) !== JSON.stringify(before)) {
      throw new Error("Launcher did not restore the desktop window bounds");
    }
    await toggleLauncherComposer();
    await launcherEditor.waitFor({ timeout: 15_000 });
    if (!(await launcherEditor.innerText()).includes("First keystrokes from the launcher")) {
      throw new Error("Launcher did not resume its draft");
    }
    await toggleLauncherComposer();
    await page.waitForURL(normalUrl);
    console.log("LAUNCHER COMPOSER focus, keystrokes, Escape, bounds and draft resume");
  }

  // Alpha window: a deep link opens it once, the menu reuses it, and an alpha ship reloads only it.
  const mainUrl = page.url();
  await page.evaluate(() => localStorage.setItem("slub:smoke-main-only", "1"));
  const alphaPromise = app.waitForEvent("window", { timeout: 30_000 });
  await app.evaluate(({ app }) => {
    app.emit("open-url", { preventDefault: () => {} }, "slubcode://alpha");
  });
  const alpha = await alphaPromise;
  alpha.on("pageerror", (error) => console.error("Alpha renderer error:", error.message));
  await alpha.waitForLoadState("domcontentloaded");
  if (!alpha.url().startsWith("t3code://alpha/")) throw new Error(`Alpha URL: ${alpha.url()}`);
  const alphaTag = alpha.getByText(/^Alpha · /);
  await alphaTag.waitFor({ timeout: 60_000 });
  if ((await alphaTag.innerText()) !== "Alpha · same as stable")
    throw new Error(`Alpha tag without an alpha lane: ${await alphaTag.innerText()}`);
  const tagShows = await alphaTag.evaluate((tag) => {
    const box = tag.getBoundingClientRect();
    return tag.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  if (!tagShows) throw new Error("The alpha tag is clipped or covered");
  const alphaTitle = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().startsWith("t3code://alpha/"))
      ?.getTitle(),
  );
  if (alphaTitle !== "Slub Code Alpha") throw new Error(`Alpha window title: ${alphaTitle}`);
  if (await alpha.evaluate(() => localStorage.getItem("slub:smoke-main-only") !== null))
    throw new Error("Alpha window shares the main window's storage");
  await app.evaluate(({ app, Menu }) => {
    app.emit("open-url", { preventDefault: () => {} }, "slubcode://alpha");
    const find = (menu: Electron.Menu | null): Electron.MenuItem | undefined =>
      menu?.items
        .map((item) => (item.label === "Open Alpha Window" ? item : find(item.submenu ?? null)))
        .find((item) => item !== undefined);
    find(Menu.getApplicationMenu())?.click();
  });
  if (app.windows().length !== 2)
    throw new Error(`Expected 2 windows, got ${app.windows().length}`);

  const bundled = NodePath.resolve(builtApp, "apps/server/dist/client");
  const stamp = JSON.parse(await NodeFSP.readFile(NodePath.join(bundled, "slub-web.json"), "utf8"));
  const shipped = NodePath.join(t3Home, "web", "1");
  await NodeFSP.cp(bundled, shipped, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(shipped, "slub-web.json"),
    JSON.stringify({ ...stamp, stamp: "Jan 2 03:04 · smoke", lane: "alpha" }),
  );
  await NodeFSP.symlink("1", NodePath.join(t3Home, "web", "alpha"));
  await alpha.getByText("Alpha · Jan 2 03:04").waitFor({ timeout: 30_000 });
  if (
    page.url() !== mainUrl ||
    !(await page.evaluate(() => localStorage.getItem("slub:smoke-main-only")))
  )
    throw new Error("The main window changed when alpha shipped");
  await alpha.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-alpha.png") });
  await alpha.emulateMedia({ colorScheme: "dark" });
  await alpha.screenshot({ path: NodePath.resolve(slub, "tmp/smoke-alpha-dark.png") });
  console.log("ALPHA", await alpha.getByText(/^Alpha · /).innerText());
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
