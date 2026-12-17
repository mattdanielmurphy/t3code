/** Tells the Slub browser extension's side panel (which frames this app) the colours the app is wearing now. */
const THEME_VARIABLE = /^--(app-theme-|font-(sans|mono))/;

/**
 * What this build handles inside the panel. "settings": the toolbar has the panel's settings gear.
 * "live-tab": the app handles current-tab state and browser tools.
 */
export const EXTENSION_CAPABILITIES = ["settings", "live-tab"] as const;

export type ExtensionThemeMessage = {
  source: "slub-code-theme";
  dark: boolean;
  vars: Record<string, string>;
  capabilities: ReadonlyArray<(typeof EXTENSION_CAPABILITIES)[number]>;
};

export function readThemeMessage(root: HTMLElement): ExtensionThemeMessage {
  const vars: Record<string, string> = {};
  for (const name of Array.from(root.style)) {
    if (THEME_VARIABLE.test(name)) vars[name] = root.style.getPropertyValue(name).trim();
  }
  return {
    source: "slub-code-theme",
    dark: root.classList.contains("dark"),
    vars,
    capabilities: EXTENSION_CAPABILITIES,
  };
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
    win.setTimeout(post, 0);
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
