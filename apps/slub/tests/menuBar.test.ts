import { describe, expect, it, vi } from "vite-plus/test";
import { stayInMenuBar } from "../hudkit/stayInMenuBar.ts";
import { buildStamp } from "../scripts/compatKey.ts";
import { repo } from "../scripts/paths.ts";

function fixture() {
  const destroy = vi.fn();
  const host = {
    createTray: vi.fn((_open: () => void, _quit: () => void) => ({ destroy })),
    hide: vi.fn(),
    restore: vi.fn(),
    quit: vi.fn(),
  };
  return { host, destroy, menu: stayInMenuBar(host) };
}

describe("Mac background host", () => {
  it("keeps one tray and the same renderer until Open, including repeated Cmd+Q", () => {
    const { menu, host, destroy } = fixture();
    const event = { preventDefault: vi.fn() };
    menu.close(event);
    menu.tuckAway();
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(menu.tucked).toBe(true);
    expect(host.createTray).toHaveBeenCalledOnce();
    expect(host.quit).not.toHaveBeenCalled();
    host.createTray.mock.calls[0]![0]();
    menu.restore();
    expect(menu.tucked).toBe(false);
    expect(destroy).toHaveBeenCalledOnce();
    expect(host.restore).toHaveBeenCalledOnce();
  });

  it("keeps full quit separate and lets updater and system shutdown close windows", () => {
    const { menu, host } = fixture();
    menu.tuckAway();
    host.createTray.mock.calls[0]![1]();
    expect(host.quit).toHaveBeenCalledOnce();
    menu.beforeQuit();
    const event = { preventDefault: vi.fn() };
    menu.close(event);
    menu.restore();
    expect(host.restore).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("uses a short spoken name and Alberta date and time across midnight", () => {
    expect(buildStamp(repo, new Date("2026-12-16T05:59:30Z"))).toMatch(
      /^[A-Z][a-z]{1,6}-202612152359$/,
    );
  });
});
