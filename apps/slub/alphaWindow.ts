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

export const DEFAULT_ALPHA_WINDOW_SIZE = {
  width: 1200,
  height: 800,
} as const;

const ALPHA_BESIDE_GAP_PX = 16;
const ALPHA_FALLBACK_OFFSET_X = 48;
const ALPHA_FALLBACK_OFFSET_Y = 36;
// Match the sidebar's desktop breakpoint so the first window can show both task panes.
const ALPHA_TWO_PANE_WIDTH = 768;

export type AlphaWindowBounds = {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
};

export type AlphaDisplayArea = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type AlphaScreenLayout = {
  readonly workArea: AlphaDisplayArea;
  readonly otherWorkAreas?: readonly AlphaDisplayArea[];
};

type AlphaWindowInput = {
  readonly isDevelopment: boolean;
  readonly platform: NodeJS.Platform;
  readonly preloadPath: string;
  readonly openExternal: (url: string) => void;
  /** The menu brings the window forward; startup and links open it without taking focus. */
  readonly focus: boolean;
};

let alphaWindow: Electron.BrowserWindow | undefined;
let opener: ((focus: boolean) => void) | undefined;
let openingAlphaWindow = false;
let pendingFocusOnOpen = false;

const liveAlphaWindow = () =>
  alphaWindow !== undefined && !alphaWindow.isDestroyed() ? alphaWindow : undefined;

const clamp = (value: number, min: number, max: number) =>
  max < min ? min : Math.min(Math.max(value, min), max);

const fitDimension = (preferred: number, min: number, available: number) =>
  Math.round(Math.min(available, Math.max(Math.min(min, available), preferred)));

function horizontalDistance(from: AlphaDisplayArea, to: AlphaDisplayArea): number {
  if (to.x >= from.x + from.width) return to.x - (from.x + from.width);
  if (from.x >= to.x + to.width) return from.x - (to.x + to.width);
  return Math.abs(to.x - from.x);
}

function pickAdjacentDisplay(
  primary: AlphaDisplayArea,
  others: readonly AlphaDisplayArea[] | undefined,
): AlphaDisplayArea | undefined {
  const candidates = (others ?? []).filter(
    (area) => area.width >= ALPHA_TWO_PANE_WIDTH && area.height >= MIN_MAIN_WINDOW_SIZE.height,
  );
  if (candidates.length === 0) return undefined;
  const toRight = candidates.filter((area) => area.x >= primary.x + primary.width);
  const pool = toRight.length > 0 ? toRight : candidates;
  return [...pool].sort(
    (left, right) => horizontalDistance(primary, left) - horizontalDistance(primary, right),
  )[0];
}

/** Places the alpha window visibly beside the stable window while keeping it on-screen. */
export function resolveAlphaWindowBounds(
  stableBounds: AlphaDisplayArea | undefined,
  layout: AlphaScreenLayout | undefined,
): AlphaWindowBounds {
  if (
    stableBounds === undefined ||
    layout === undefined ||
    layout.workArea.width <= 0 ||
    layout.workArea.height <= 0
  ) {
    return { ...DEFAULT_ALPHA_WINDOW_SIZE };
  }

  const { workArea } = layout;
  const preferredWidth = Math.min(
    DEFAULT_ALPHA_WINDOW_SIZE.width,
    Math.max(ALPHA_TWO_PANE_WIDTH, stableBounds.width),
  );
  const height = fitDimension(
    Math.max(stableBounds.height, MIN_MAIN_WINDOW_SIZE.height),
    MIN_MAIN_WINDOW_SIZE.height,
    workArea.height,
  );

  const rightX = stableBounds.x + stableBounds.width + ALPHA_BESIDE_GAP_PX;
  const rightSpace = workArea.x + workArea.width - rightX;
  if (rightSpace >= ALPHA_TWO_PANE_WIDTH) {
    const width = Math.round(Math.min(preferredWidth, rightSpace));
    const y = Math.round(clamp(stableBounds.y, workArea.y, workArea.y + workArea.height - height));
    return { x: Math.round(rightX), y, width, height };
  }

  const leftSpace = stableBounds.x - ALPHA_BESIDE_GAP_PX - workArea.x;
  if (leftSpace >= ALPHA_TWO_PANE_WIDTH) {
    const width = Math.round(Math.min(preferredWidth, leftSpace));
    const x = Math.round(stableBounds.x - ALPHA_BESIDE_GAP_PX - width);
    const y = Math.round(clamp(stableBounds.y, workArea.y, workArea.y + workArea.height - height));
    return { x, y, width, height };
  }

  const adjacent = pickAdjacentDisplay(workArea, layout.otherWorkAreas);
  if (adjacent !== undefined) {
    const width = fitDimension(preferredWidth, ALPHA_TWO_PANE_WIDTH, adjacent.width);
    const adjacentHeight = fitDimension(
      Math.max(stableBounds.height, DEFAULT_ALPHA_WINDOW_SIZE.height),
      MIN_MAIN_WINDOW_SIZE.height,
      adjacent.height,
    );
    const onRight = adjacent.x >= workArea.x + workArea.width;
    const onLeft = adjacent.x + adjacent.width <= workArea.x;
    const desiredX = onRight
      ? adjacent.x + ALPHA_BESIDE_GAP_PX
      : onLeft
        ? adjacent.x + adjacent.width - width - ALPHA_BESIDE_GAP_PX
        : adjacent.x + Math.round((adjacent.width - width) / 2);
    const x = Math.round(clamp(desiredX, adjacent.x, adjacent.x + adjacent.width - width));
    const y = Math.round(
      clamp(stableBounds.y, adjacent.y, adjacent.y + adjacent.height - adjacentHeight),
    );
    return { x, y, width, height: adjacentHeight };
  }

  const maxFallbackWidth = Math.max(
    Math.min(ALPHA_TWO_PANE_WIDTH, workArea.width),
    workArea.width - ALPHA_FALLBACK_OFFSET_X,
  );
  const maxFallbackHeight = Math.max(
    Math.min(MIN_MAIN_WINDOW_SIZE.height, workArea.height),
    workArea.height - ALPHA_FALLBACK_OFFSET_Y,
  );
  const width = fitDimension(preferredWidth, ALPHA_TWO_PANE_WIDTH, maxFallbackWidth);
  const fallbackHeight = fitDimension(height, MIN_MAIN_WINDOW_SIZE.height, maxFallbackHeight);
  const desiredX =
    rightSpace >= leftSpace
      ? stableBounds.x + ALPHA_FALLBACK_OFFSET_X
      : stableBounds.x - ALPHA_FALLBACK_OFFSET_X;
  const x = Math.round(clamp(desiredX, workArea.x, workArea.x + workArea.width - width));
  const y = Math.round(
    clamp(
      stableBounds.y + ALPHA_FALLBACK_OFFSET_Y,
      workArea.y,
      workArea.y + workArea.height - fallbackHeight,
    ),
  );
  return { x, y, width, height: fallbackHeight };
}

function readLiveWindowBounds(
  window: Electron.BrowserWindow | undefined,
): AlphaDisplayArea | undefined {
  if (window === undefined) return undefined;
  try {
    if (window.isDestroyed()) return undefined;
    const bounds = window.getBounds();
    if (
      !Number.isFinite(bounds.x) ||
      !Number.isFinite(bounds.y) ||
      !Number.isFinite(bounds.width) ||
      !Number.isFinite(bounds.height) ||
      bounds.width <= 0 ||
      bounds.height <= 0
    ) {
      return undefined;
    }
    return bounds;
  } catch {
    return undefined;
  }
}

function readScreenLayout(
  stableBounds: AlphaDisplayArea | undefined,
): AlphaScreenLayout | undefined {
  if (stableBounds === undefined) return undefined;
  try {
    const primary = Electron.screen.getDisplayMatching(stableBounds);
    const otherWorkAreas = Electron.screen
      .getAllDisplays()
      .filter((display) => display.id !== primary.id)
      .map((display) => display.workArea);
    return { workArea: primary.workArea, otherWorkAreas };
  } catch {
    return undefined;
  }
}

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
  if (openingAlphaWindow) {
    if (input.focus) pendingFocusOnOpen = true;
    return;
  }

  openingAlphaWindow = true;
  pendingFocusOnOpen = input.focus;
  yield* Effect.gen(function* () {
    yield* Effect.promise(() => Electron.app.whenReady());
    const liveAfterReady = liveAlphaWindow();
    if (liveAfterReady !== undefined) {
      if (pendingFocusOnOpen) yield* electronWindow.reveal(liveAfterReady);
      return;
    }

    const mainWindow = yield* electronWindow.main;
    const stableBounds = readLiveWindowBounds(Option.getOrUndefined(mainWindow));
    const bounds = resolveAlphaWindowBounds(stableBounds, readScreenLayout(stableBounds));
    const window = yield* electronWindow.create(
      {
        ...bounds,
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
    const shouldFocus = pendingFocusOnOpen;
    window.once("ready-to-show", () => {
      if (window.isDestroyed()) return;
      if (shouldFocus) window.show();
      else window.showInactive();
    });
    void window.loadURL(applicationUrl).catch(() => undefined);
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        openingAlphaWindow = false;
        pendingFocusOnOpen = false;
      }),
    ),
  );
});

/** DesktopClerk registers how to open the window once the app's services are running. */
export function setAlphaWindowOpener(open: ((focus: boolean) => void) | undefined) {
  opener = open;
  ElectronWindow.registerAlphaWindowOpener(open);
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

export function resetAlphaWindowForTest() {
  alphaWindow = undefined;
  opener = undefined;
  openingAlphaWindow = false;
  pendingFocusOnOpen = false;
  ElectronWindow.registerAlphaWindowOpener(undefined);
  ElectronWindow.resetAlphaWindowStartupForTest();
}
