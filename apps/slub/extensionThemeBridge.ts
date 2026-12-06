/** Tells the Slub browser extension's side panel (which frames this app) the colours the app is wearing now. */
const THEME_VARIABLE = /^--(app-theme-|font-(sans|mono))/;

export type ExtensionThemeMessage = {
  source: "slub-code-theme";
  dark: boolean;
  vars: Record<string, string>;
};

export function readThemeMessage(root: HTMLElement): ExtensionThemeMessage {
  const vars: Record<string, string> = {};
  for (const name of Array.from(root.style)) {
    if (THEME_VARIABLE.test(name)) vars[name] = root.style.getPropertyValue(name).trim();
  }
  return { source: "slub-code-theme", dark: root.classList.contains("dark"), vars };
}

export function startExtensionThemeBridge(win: Window = window) {
  if (win.parent === win) return;
  const root = win.document.documentElement;
  let queued = false;
  const post = () => {
    queued = false;
    win.parent.postMessage(readThemeMessage(root), "*");
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    win.requestAnimationFrame(post);
  };
  // The palette is applied as inline custom properties, so watching style and class sees every change.
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    attributeFilter: ["style", "class"],
  });
  win.addEventListener("message", (event) => {
    if (event.source === win.parent && event.data?.type === "slub-theme-request") post();
  });
  schedule();
}

if (typeof window !== "undefined") startExtensionThemeBridge();
