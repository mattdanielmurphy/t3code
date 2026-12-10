import * as Electron from "electron";
import {
  isLauncherComposerLink,
  LAUNCHER_COMPOSER_CHANNEL,
  LAUNCHER_COMPOSER_REQUEST,
  type LauncherComposerRequest,
} from "./launcherComposerContract.ts";

let main: Electron.BrowserWindow | undefined;
let ensureWindow: (() => void) | undefined;
let revealWindow: (() => void) | undefined;
let listening = false;
let pending = false;
let closing = false;
let timeout: ReturnType<typeof setTimeout> | undefined;
let presentation:
  | {
      bounds: Electron.Rectangle;
      maximized: boolean;
      minimized: boolean;
      compact: boolean;
      visible: boolean;
      focused: boolean;
    }
  | undefined;

function tellRenderer(action: LauncherComposerRequest) {
  main?.webContents.send(LAUNCHER_COMPOSER_REQUEST, action);
}

function reset(reveal: boolean, dismiss: boolean) {
  clearTimeout(timeout);
  pending = false;
  closing = false;
  const previous = presentation;
  if (!main || main.isDestroyed() || !previous) return;
  if (dismiss && !previous.focused && !previous.minimized) main.hide();
  if (previous.compact) {
    main.setBounds(previous.bounds);
    if (previous.maximized) main.maximize();
  }
  presentation = undefined;
  if (reveal) {
    revealWindow?.();
  } else if (dismiss && previous.minimized) {
    main.minimize();
  } else if (dismiss && !previous.focused && previous.visible) {
    main.showInactive();
  }
}

function present(window: Electron.BrowserWindow) {
  const compact = !window.isFullScreen();
  presentation = {
    bounds: window.getNormalBounds(),
    maximized: window.isMaximized(),
    minimized: window.isMinimized(),
    visible: window.isVisible(),
    focused: window.isFocused(),
    compact,
  };
  if (presentation.minimized) window.restore();
  if (compact) {
    const { workArea } = Electron.screen.getDisplayNearestPoint(
      Electron.screen.getCursorScreenPoint(),
    );
    const [minWidth, minHeight] = window.getMinimumSize();
    const width = Math.min(Math.max(900, minWidth ?? 0), workArea.width);
    const height = Math.min(Math.max(540, minHeight ?? 0), workArea.height);
    if (presentation.maximized) window.unmaximize();
    window.setBounds({
      width,
      height,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + (workArea.height - height) * 0.22),
    });
  }
  revealWindow?.();
}

export function setLauncherComposerWindowCreator(create: () => void) {
  ensureWindow = create;
}

export function launcherComposerOwnsBounds(window: Electron.BrowserWindow): boolean {
  return main === window && presentation !== undefined;
}

export function launcherComposerDefersReveal(window: Electron.BrowserWindow): boolean {
  return main === window && (pending || closing || presentation !== undefined);
}

export function installLauncherComposerWindow(window: Electron.BrowserWindow, reveal: () => void) {
  main = window;
  revealWindow = reveal;
  listening = false;
  const onState = (event: Electron.IpcMainEvent, state: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      return;
    }
    if (state === "listening") {
      listening = true;
      if (pending) tellRenderer("open");
    } else if (state === "ready" && pending) {
      clearTimeout(timeout);
      pending = false;
      present(window);
    } else if (state === "dismissed" && (pending || closing || presentation)) {
      reset(false, true);
    } else if ((state === "finished" || state === "unavailable") && (pending || presentation)) {
      if (!presentation && state === "unavailable") reveal();
      reset(state === "finished", false);
    }
  };
  Electron.ipcMain.on(LAUNCHER_COMPOSER_CHANNEL, onState);
  window.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    listening = false;
    if (presentation || closing) reset(false, false);
  });
  window.on("closed", () => {
    Electron.ipcMain.removeListener(LAUNCHER_COMPOSER_CHANNEL, onState);
    if (main !== window) return;
    clearTimeout(timeout);
    main = undefined;
    revealWindow = undefined;
    pending = false;
    listening = false;
    closing = false;
    presentation = undefined;
  });
}

export function openLauncherComposerLink(
  url: string | undefined,
  platform: NodeJS.Platform,
): boolean {
  if (platform !== "darwin" || !isLauncherComposerLink(url)) return false;
  if (closing) return true;
  if (presentation || pending) {
    if (listening) {
      closing = true;
      pending = false;
      tellRenderer("close");
    } else {
      reset(false, true);
    }
    return true;
  }

  pending = true;
  if (main && listening) tellRenderer("open");
  else if (!main) ensureWindow?.();
  // If sign-in, backend startup, or a renderer failure blocks the editor, reveal normal setup.
  timeout = setTimeout(() => {
    pending = false;
    if (listening) tellRenderer("close");
    if (main && !main.isDestroyed()) revealWindow?.();
  }, 15_000);
  return true;
}
