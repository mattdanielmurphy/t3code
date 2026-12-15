// HUD Kit · Electron adapter for StayInMenuBar.swift. The host owns native menu items.
export function stayInMenuBar(host: {
  createTray: (open: () => void, quit: () => void) => { destroy(): void };
  hide: () => void;
  restore: () => void;
  quit: () => void;
}) {
  let tray: { destroy(): void } | undefined;
  let terminating = false;

  function restore() {
    if (!tray || terminating) return;
    const previous = tray;
    tray = undefined;
    previous.destroy();
    host.restore();
  }

  function tuckAway() {
    if (terminating) return;
    tray ??= host.createTray(restore, host.quit);
    host.hide();
  }

  return {
    get tucked() { return tray !== undefined; },
    tuckAway,
    restore,
    close(event: { preventDefault(): void }) {
      if (terminating) return;
      event.preventDefault();
      tuckAway();
    },
    beforeQuit() { terminating = true; },
  };
}
