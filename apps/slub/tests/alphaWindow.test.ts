import { it } from "@effect/vitest";
import { afterEach, describe, expect, vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Electron from "electron";

const mockElectron = vi.hoisted(() => {
  let readyPromise: Promise<void> = Promise.resolve();
  return {
    getReadyPromise: () => readyPromise,
    setReadyPromise: (next: Promise<void>) => {
      readyPromise = next;
    },
    shouldUseDarkColors: false,
    getDisplayMatching: vi.fn((_rect: Electron.Rectangle) => ({
      id: 1,
      workArea: { x: 0, y: 25, width: 2560, height: 1415 },
    })),
    getAllDisplays: vi.fn(() => [{ id: 1, workArea: { x: 0, y: 25, width: 2560, height: 1415 } }]),
  };
});

vi.mock("electron", () => ({
  app: {
    whenReady: () => mockElectron.getReadyPromise(),
  },
  nativeTheme: {
    get shouldUseDarkColors() {
      return mockElectron.shouldUseDarkColors;
    },
  },
  screen: {
    getDisplayMatching: (rect: Electron.Rectangle) => mockElectron.getDisplayMatching(rect),
    getAllDisplays: () => mockElectron.getAllDisplays(),
  },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
}));

import * as ElectronWindow from "../../desktop/src/electron/ElectronWindow.ts";
import {
  ALPHA_WINDOW_TITLE,
  DEFAULT_ALPHA_WINDOW_SIZE,
  alphaWindowForSender,
  isAlphaWindowLink,
  isAlphaWindowSender,
  openAlphaWindow,
  openAlphaWindowLink,
  requestAlphaWindow,
  resetAlphaWindowForTest,
  resolveAlphaWindowBounds,
  setAlphaWindowOpener,
} from "../alphaWindow.ts";

function makeFakeWindow(bounds = { x: 100, y: 80, width: 1100, height: 780 }, id = 10) {
  const windowListeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const mainFrame = { frameId: id };
  let destroyed = false;

  const addListener = (event: string, listener: (...args: unknown[]) => void) => {
    const existing = windowListeners.get(event) ?? [];
    existing.push(listener);
    windowListeners.set(event, existing);
  };

  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of windowListeners.get(event) ?? []) {
      listener(...args);
    }
  };

  const webContents = {
    id,
    mainFrame,
    setWindowOpenHandler: vi.fn(),
    on: vi.fn(),
    setIgnoreMenuShortcuts: vi.fn(),
  };

  const win = {
    id,
    isDestroyed: vi.fn(() => destroyed),
    getBounds: vi.fn(() => bounds),
    setTitle: vi.fn(),
    show: vi.fn(),
    showInactive: vi.fn(),
    loadURL: vi.fn(() => Promise.resolve()),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      addListener(event, listener);
    }),
    once: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const wrapped = (...args: unknown[]) => {
        const list = windowListeners.get(event) ?? [];
        windowListeners.set(
          event,
          list.filter((entry) => entry !== wrapped),
        );
        listener(...args);
      };
      addListener(event, wrapped);
    }),
    webContents,
  };

  return {
    window: win as unknown as Electron.BrowserWindow,
    raw: win,
    emit,
    destroy: () => {
      destroyed = true;
      emit("closed");
    },
  };
}

function makeElectronWindowLayer(options: {
  readonly main?: Electron.BrowserWindow;
  readonly createImpl: (
    opts: Electron.BrowserWindowConstructorOptions,
    behavior?: { readonly auxiliary?: boolean },
  ) => Effect.Effect<Electron.BrowserWindow, ElectronWindow.ElectronWindowCreateError>;
  readonly revealSpy?: (window: Electron.BrowserWindow) => void;
}) {
  const revealSpy = options.revealSpy ?? vi.fn();
  return Layer.succeed(ElectronWindow.ElectronWindow, {
    create: options.createImpl,
    main: Effect.succeed(Option.fromNullishOr(options.main)),
    currentMainOrFirst: Effect.succeed(Option.fromNullishOr(options.main)),
    focusedMainOrFirst: Effect.succeed(Option.fromNullishOr(options.main)),
    setMain: () => Effect.void,
    clearMain: () => Effect.void,
    prepareReveal: () => Effect.succeed(false),
    reveal: (win) =>
      Effect.sync(() => {
        revealSpy(win);
      }),
    sendAll: () => Effect.void,
    destroyAll: Effect.void,
    syncAllAppearance: () => Effect.void,
  } satisfies ElectronWindow.ElectronWindow["Service"]);
}

afterEach(() => {
  resetAlphaWindowForTest();
  mockElectron.setReadyPromise(Promise.resolve());
  mockElectron.shouldUseDarkColors = false;
  mockElectron.getDisplayMatching.mockReset();
  mockElectron.getDisplayMatching.mockReturnValue({
    id: 1,
    workArea: { x: 0, y: 25, width: 2560, height: 1415 },
  });
  mockElectron.getAllDisplays.mockReset();
  mockElectron.getAllDisplays.mockReturnValue([
    { id: 1, workArea: { x: 0, y: 25, width: 2560, height: 1415 } },
  ]);
});

describe("resolveAlphaWindowBounds", () => {
  it("falls back to default size when stable bounds or screen layout are unavailable", () => {
    expect(resolveAlphaWindowBounds(undefined, undefined)).toEqual(DEFAULT_ALPHA_WINDOW_SIZE);
    expect(
      resolveAlphaWindowBounds({ x: 100, y: 80, width: 1100, height: 780 }, undefined),
    ).toEqual(DEFAULT_ALPHA_WINDOW_SIZE);
  });

  it("places alpha to the right of stable when horizontal space fits", () => {
    expect(
      resolveAlphaWindowBounds(
        { x: 100, y: 80, width: 1100, height: 780 },
        { workArea: { x: 0, y: 25, width: 2560, height: 1415 } },
      ),
    ).toEqual({ x: 1216, y: 80, width: 1100, height: 780 });
  });

  it("places alpha to the left of stable when the right side is too narrow", () => {
    expect(
      resolveAlphaWindowBounds(
        { x: 800, y: 40, width: 1100, height: 780 },
        { workArea: { x: 0, y: 25, width: 1920, height: 1055 } },
      ),
    ).toEqual({ x: 0, y: 40, width: 784, height: 780 });
  });

  it("uses an adjacent display when stable fills the primary display", () => {
    expect(
      resolveAlphaWindowBounds(
        { x: 0, y: 25, width: 1920, height: 1055 },
        {
          workArea: { x: 0, y: 25, width: 1920, height: 1055 },
          otherWorkAreas: [{ x: 1920, y: 25, width: 1920, height: 1055 }],
        },
      ),
    ).toEqual({ x: 1936, y: 25, width: 1200, height: 1055 });
  });

  it("offsets visibly inside the same work area when single-display space is tight", () => {
    const result = resolveAlphaWindowBounds(
      { x: 170, y: 45, width: 1100, height: 780 },
      { workArea: { x: 0, y: 25, width: 1440, height: 875 } },
    );
    expect(result.x).toBeGreaterThan(170);
    expect(result.y).toBeGreaterThan(45);
    expect((result.x ?? 0) + result.width).toBeLessThanOrEqual(1440);
    expect((result.y ?? 0) + result.height).toBeLessThanOrEqual(900);
  });

  it("keeps room for both panes when only a mobile-sized window would fit beside stable", () => {
    expect(
      resolveAlphaWindowBounds(
        { x: 0, y: 25, width: 890, height: 660 },
        { workArea: { x: 0, y: 25, width: 1440, height: 875 } },
      ),
    ).toEqual({ x: 48, y: 61, width: 890, height: 660 });
  });
});

describe("openAlphaWindow and lifecycle hooks", () => {
  const open = (focus: boolean, isDevelopment = false) =>
    openAlphaWindow({
      isDevelopment,
      platform: "darwin",
      preloadPath: "/app/preload.cjs",
      openExternal: () => {},
      focus,
    });

  it.effect(
    "opens alpha beside stable as an auxiliary window using showInactive without taking focus",
    () =>
      Effect.gen(function* () {
        const main = makeFakeWindow({ x: 100, y: 80, width: 1100, height: 780 }, 1);
        const alpha = makeFakeWindow({ x: 1216, y: 80, width: 1100, height: 780 }, 2);
        const created: Array<{
          options: Electron.BrowserWindowConstructorOptions;
          behavior?: { readonly auxiliary?: boolean } | undefined;
        }> = [];
        const revealSpy = vi.fn();

        const layer = makeElectronWindowLayer({
          main: main.window,
          revealSpy,
          createImpl: (options, behavior) =>
            Effect.sync(() => {
              created.push({ options, behavior });
              return alpha.window;
            }),
        });

        yield* open(false).pipe(Effect.provide(layer));

        expect(created).toHaveLength(1);
        expect(created[0]?.behavior).toEqual({ auxiliary: true });
        expect(created[0]?.options).toMatchObject({
          x: 1216,
          y: 80,
          width: 1100,
          height: 780,
          show: false,
          title: ALPHA_WINDOW_TITLE,
        });
        expect(alpha.raw.loadURL).toHaveBeenCalledWith("t3code://alpha/");
        expect(alpha.raw.show).not.toHaveBeenCalled();
        expect(alpha.raw.showInactive).not.toHaveBeenCalled();

        alpha.emit("ready-to-show");
        expect(alpha.raw.showInactive).toHaveBeenCalledTimes(1);
        expect(alpha.raw.show).not.toHaveBeenCalled();
        expect(revealSpy).not.toHaveBeenCalled();

        // IPC trust helpers recognize the live alpha window.
        expect(
          isAlphaWindowSender({
            sender: { id: alpha.raw.webContents.id },
            senderFrame: alpha.raw.webContents.mainFrame,
          }),
        ).toBe(true);
        expect(alphaWindowForSender({ sender: { id: alpha.raw.webContents.id } })).toBe(
          alpha.window,
        );

        // Background reopen leaves an already-open alpha window alone without stealing focus.
        yield* open(false).pipe(Effect.provide(layer));
        expect(created).toHaveLength(1);
        expect(revealSpy).not.toHaveBeenCalled();

        // Manual reopen focuses the existing alpha window without creating a second one.
        yield* open(true).pipe(Effect.provide(layer));
        expect(created).toHaveLength(1);
        expect(revealSpy).toHaveBeenCalledWith(alpha.window);
      }),
  );

  it.effect("creates only one window on concurrent opens and honors a focus upgrade", () =>
    Effect.gen(function* () {
      let resolveReady!: () => void;
      mockElectron.setReadyPromise(
        new Promise<void>((resolve) => {
          resolveReady = resolve;
        }),
      );

      const alpha = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, 3);
      let createCount = 0;
      const layer = makeElectronWindowLayer({
        createImpl: () =>
          Effect.sync(() => {
            createCount += 1;
            return alpha.window;
          }),
      });

      const first = yield* open(false, true).pipe(
        Effect.provide(layer),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* open(true, true).pipe(Effect.provide(layer));

      resolveReady();
      yield* Fiber.join(first);

      expect(createCount).toBe(1);
      expect(alpha.raw.loadURL).toHaveBeenCalledWith("t3code-dev://alpha/");
      alpha.emit("ready-to-show");
      expect(alpha.raw.show).toHaveBeenCalledTimes(1);
      expect(alpha.raw.showInactive).not.toHaveBeenCalled();
    }),
  );

  it.effect("allows manual reopen after close or after a failed creation attempt", () =>
    Effect.gen(function* () {
      mockElectron.getDisplayMatching.mockImplementation(() => {
        throw new Error("screen unavailable");
      });

      let shouldFail = true;
      const alpha = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, 4);
      const createdBounds: Electron.BrowserWindowConstructorOptions[] = [];
      const layer = makeElectronWindowLayer({
        createImpl: (options) =>
          shouldFail
            ? Effect.fail(
                new ElectronWindow.ElectronWindowCreateError({
                  options: {
                    title: ALPHA_WINDOW_TITLE,
                    width: 1200,
                    height: 800,
                    minWidth: 400,
                    minHeight: 360,
                    show: false,
                    modal: null,
                    frame: null,
                    transparent: null,
                    backgroundColor: "#ffffff",
                    webPreferences: {
                      preload: "/app/preload.cjs",
                      partition: null,
                      backgroundThrottling: null,
                      sandbox: true,
                      contextIsolation: true,
                      nodeIntegration: false,
                      webviewTag: false,
                    },
                  },
                  cause: new Error("create failed"),
                }),
              )
            : Effect.sync(() => {
                createdBounds.push(options);
                return alpha.window;
              }),
      });

      const failure = yield* open(false).pipe(Effect.provide(layer), Effect.flip);
      expect(failure).toBeInstanceOf(ElectronWindow.ElectronWindowCreateError);

      shouldFail = false;
      yield* open(true).pipe(Effect.provide(layer));
      expect(createdBounds).toHaveLength(1);
      expect(createdBounds[0]?.width).toBe(DEFAULT_ALPHA_WINDOW_SIZE.width);
      expect(createdBounds[0]?.height).toBe(DEFAULT_ALPHA_WINDOW_SIZE.height);

      alpha.destroy();
      yield* open(false).pipe(Effect.provide(layer));
      expect(createdBounds).toHaveLength(2);
    }),
  );

  it("bridges setAlphaWindowOpener to ElectronWindow startup and preserves deep-link behavior", () => {
    const calls: boolean[] = [];
    setAlphaWindowOpener((focus) => calls.push(focus));

    expect(ElectronWindow.hasAlphaWindowOpener()).toBe(true);
    expect(ElectronWindow.requestAlphaWindowOnStartup(true)).toBe(true);
    expect(ElectronWindow.requestAlphaWindowOnStartup(true)).toBe(false);
    expect(calls).toEqual([false]);

    expect(isAlphaWindowLink("slubcode://alpha")).toBe(true);
    expect(isAlphaWindowLink("t3code://alpha/")).toBe(true);
    expect(isAlphaWindowLink("t3code-dev://alpha")).toBe(true);
    expect(isAlphaWindowLink("slubcode://compose")).toBe(false);

    expect(openAlphaWindowLink("slubcode://alpha")).toBe(true);
    expect(openAlphaWindowLink("slubcode://other")).toBe(false);
    requestAlphaWindow(true);
    expect(calls).toEqual([false, false, true]);
  });
});
