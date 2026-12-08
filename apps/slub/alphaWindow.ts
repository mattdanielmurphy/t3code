import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import { getDesktopScheme } from "../desktop/src/electron/ElectronProtocol.ts";
import {
  parseSafeExternalUrl,
  parseWebExternalUrl,
} from "../desktop/src/electron/ElectronShell.ts";
import * as ElectronWindow from "../desktop/src/electron/ElectronWindow.ts";
import { MIN_MAIN_WINDOW_SIZE } from "../desktop/src/settings/DesktopAppSettings.ts";
import { WEB_ALPHA_HOST } from "./webLane.ts";

export const ALPHA_WINDOW_TITLE = "Slub Code Alpha";

type AlphaWindowInput = {
  readonly isDevelopment: boolean;
  readonly platform: NodeJS.Platform;
  readonly preloadPath: string;
  readonly openExternal: (url: string) => void;
  /** The menu brings the window forward; a link opens it behind whatever has focus. */
  readonly focus: boolean;
};

let alphaWindow: Electron.BrowserWindow | undefined;
let opener: ((focus: boolean) => void) | undefined;

const liveAlphaWindow = () =>
  alphaWindow !== undefined && !alphaWindow.isDestroyed() ? alphaWindow : undefined;

/** The alpha window's renderer gets the same IPC bridge as the main window. */
export function isAlphaWindowSender(event: {
  readonly sender: { readonly id: number };
  readonly senderFrame?: unknown;
}): boolean {
  const window = liveAlphaWindow();
  return (
    window !== undefined &&
    window.webContents.id === event.sender.id &&
    window.webContents.mainFrame === event.senderFrame
  );
}

/** The alpha window when it sent this IPC event, for handlers that act on the sender's window. */
export const alphaWindowForSender = (event: { readonly sender: { readonly id: number } }) => {
  const window = liveAlphaWindow();
  return window !== undefined && window.webContents.id === event.sender.id ? window : undefined;
};

export const isAlphaWindowLink = (url: string) =>
  /^(?:slubcode|t3code|t3code-dev):\/\/alpha\/?$/i.test(url.trim());

export const openAlphaWindow = Effect.fn("slub.alphaWindow.open")(function* (
  input: AlphaWindowInput,
) {
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const existing = liveAlphaWindow();
  if (existing !== undefined) {
    if (input.focus) yield* electronWindow.reveal(existing);
    return;
  }
  yield* Effect.promise(() => Electron.app.whenReady());
  const window = yield* electronWindow.create(
    {
      width: 1200,
      height: 800,
      minWidth: MIN_MAIN_WINDOW_SIZE.width,
      minHeight: MIN_MAIN_WINDOW_SIZE.height,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: Electron.nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
      title: ALPHA_WINDOW_TITLE,
      ...(input.platform === "darwin"
        ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 19 } }
        : {}),
      webPreferences: {
        preload: input.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Previews attach to the main window only.
        webviewTag: false,
      },
    },
    { auxiliary: true },
  );
  alphaWindow = window;
  window.on("closed", () => {
    if (alphaWindow === window) alphaWindow = undefined;
  });
  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(ALPHA_WINDOW_TITLE);
  });

  const applicationUrl = `${getDesktopScheme(input.isDevelopment)}://${WEB_ALPHA_HOST}/`;
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (Option.isSome(parseWebExternalUrl(url))) input.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(applicationUrl)) return;
    event.preventDefault();
    if (Option.isSome(parseSafeExternalUrl(url))) input.openExternal(url);
  });
  window.webContents.on("before-input-event", (_event, keyInput) => {
    // Cmd/Ctrl+W reaches the renderer, as in the main window.
    window.webContents.setIgnoreMenuShortcuts(
      (input.platform === "darwin" ? keyInput.meta : keyInput.control) &&
        !keyInput.alt &&
        !keyInput.shift &&
        keyInput.key.toLowerCase() === "w",
    );
  });
  window.webContents.on("context-menu", (_event, params) => {
    Electron.Menu.buildFromTemplate([
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    ]).popup({ window });
  });
  window.once("ready-to-show", () => {
    if (input.focus) window.show();
    else window.showInactive();
  });
  void window.loadURL(applicationUrl).catch(() => undefined);
});

/** DesktopClerk registers how to open the window once the app's services are running. */
export function setAlphaWindowOpener(open: (focus: boolean) => void) {
  opener = open;
}

export function requestAlphaWindow(focus: boolean) {
  opener?.(focus);
}

/** `slubcode://alpha` opens the window in the background and leaves an open one alone. */
export function openAlphaWindowLink(url: string): boolean {
  if (!isAlphaWindowLink(url)) return false;
  requestAlphaWindow(false);
  return true;
}
