// The desktop process accepts only this action, with no prompt or other data in the URL.
export const LAUNCHER_COMPOSER_REQUEST = "slub:launcher-composer-request";
export const LAUNCHER_COMPOSER_CHANNEL = "slub:launcher-composer-state";

export function isLauncherComposerLink(url: string | undefined): boolean {
  return url !== undefined && /^(?:slubcode|t3code|t3code-dev):\/\/compose\/?$/i.test(url);
}

export type LauncherComposerState =
  | "listening"
  | "ready"
  | "dismissed"
  | "finished"
  | "unavailable";
export type LauncherComposerRequest = "open" | "close";

export interface LauncherComposerBridge {
  onRequest(receive: (action: LauncherComposerRequest) => void): () => void;
  report(state: LauncherComposerState): void;
}
