// @effect-diagnostics nodeBuiltinImport:off -- macOS main process only.
import * as Electron from "electron";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeChildProcess from "node:child_process";
import { stayInMenuBar } from "./hudkit/stayInMenuBar.ts";

const home = process.env.T3CODE_HOME || NodePath.join(NodeOS.homedir(), ".slub");
const stopFile = NodePath.join(home, "menu-bar-quit");
const tuckedFile = NodePath.join(home, "menu-bar-hidden");
const managed =
  process.execPath === "/Applications/Slub Code.app/Contents/MacOS/Slub" &&
  home === NodePath.join(NodeOS.homedir(), ".slub");
let main: Electron.BrowserWindow | undefined;
let ready = false;

function remember(file: string, value: string) {
  if (!managed) return;
  NodeFS.mkdirSync(home, { recursive: true, mode: 0o700 });
  NodeFS.writeFileSync(file, value, { mode: 0o600 });
}

function quitCompletely() {
  const choice = Electron.dialog.showMessageBoxSync({
    type: "warning",
    message: "Quit Slub Code completely?",
    detail:
      "This interrupts any agents running on this Mac. Resuming may use more quota or cost extra if agents read the same files again.",
    buttons: ["Keep Running", "Quit Completely"],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice !== 1) return;

  // Only an explicit full quit disarms recovery. SIGTERM, system shutdown and updates
  // still use Electron's existing backend drain without changing the user's preference.
  remember(stopFile, String(process.pid));
  Electron.app.quit();
}

export const menuBar = stayInMenuBar({
  createTray(open, quit) {
    const icon = Electron.nativeImage.createFromPath(
      NodePath.join(process.resourcesPath, "icon.png"),
    );
    const tray = new Electron.Tray(icon.resize({ width: 18, height: 18 }));
    tray.setToolTip("Slub Code");
    tray.setContextMenu(
      Electron.Menu.buildFromTemplate([
        { label: "Open Slub Code", click: open },
        { type: "separator" },
        { label: "Quit Slub Code Completely", click: quit },
      ]),
    );
    return tray;
  },
  hide() {
    if (main && !main.isDestroyed()) main.hide();
    Electron.app.hide();
    Electron.app.dock?.hide();
    remember(tuckedFile, "1");
  },
  restore() {
    remember(tuckedFile, "");
    void Electron.app.dock?.show();
    Electron.app.show();
    if (main && !main.isDestroyed()) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
  },
  quit: quitCompletely,
});

export function installMenuBar(platform: NodeJS.Platform) {
  if (platform !== "darwin" || ready) return;
  ready = true;
  const stampFile = NodePath.join(
    Electron.app.getAppPath(),
    "apps/server/dist/client/slub-web.json",
  );
  if (Electron.app.isPackaged && NodeFS.existsSync(stampFile)) {
    const { stamp } = JSON.parse(NodeFS.readFileSync(stampFile, "utf8"));
    Electron.app.setAboutPanelOptions({
      applicationName: "Slub Code",
      applicationVersion: Electron.app.getVersion(),
      version: stamp,
    });
  }
  Electron.app.on("before-quit", menuBar.beforeQuit);
  Electron.app.on("activate", menuBar.restore);
  if (managed && NodeFS.existsSync(stopFile) && NodeFS.statSync(stopFile).size > 0) {
    remember(stopFile, "");
    // A manual reopen after Quit Completely must itself be supervised.
    NodeChildProcess.execFile(
      "/bin/launchctl",
      ["kickstart", `gui/${process.getuid!()}/cc.slub.presence`],
      () => {},
    );
  }
  if (process.argv.includes("--slub-background")) menuBar.tuckAway();
  else remember(tuckedFile, "");
}

export function attachMenuBarWindow(window: Electron.BrowserWindow) {
  if (!ready) return;
  main = window;
  window.on("close", menuBar.close);
  window.on("closed", () => {
    if (main === window) main = undefined;
  });
}

export const menuBarCommands = [
  { label: "Hide to Menu Bar", accelerator: "Cmd+Q", click: menuBar.tuckAway },
  { label: "Quit Slub Code Completely", accelerator: "Alt+Cmd+Q", click: quitCompletely },
];
