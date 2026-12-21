import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

export function makeDesktopBridge() {
  const menuListeners = new Set<(action: string) => void>();
  const noopUnsubscribe = () => {};
  const desktopBridge = {
    getAppBranding: () => null,
    getRelayTelemetryEnabled: () => false,
    getClientPlatform: () => "darwin",
    getSystemLocale: () => "en-US",
    getPreferredSystemLanguages: () => ["en-US"],
    setNotificationBadge: async () => {},
    getClientSettings: async () => DEFAULT_CLIENT_SETTINGS,
    setClientSettings: async () => {},
    getConnectionCatalog: async () => null,
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentBearerToken: async () => null,
    getLocalEnvironmentEnabled: () => true,
    getWindowFullscreenState: () => false,
    onWindowFullscreenStateChange: () => noopUnsubscribe,
    getWindowZoomFactor: () => 1,
    setTheme: async () => {},
    listPendingSnapShots: async () => [],
    onSnapShotEvent: () => noopUnsubscribe,
    onSshPasswordPrompt: () => noopUnsubscribe,
    onSshPasswordPromptSettled: () => noopUnsubscribe,
    onQuitShortcut: () => noopUnsubscribe,
    onTrackpadScrollBegin: () => noopUnsubscribe,
    onTrackpadScrollEnd: () => noopUnsubscribe,
    onNotificationBadgeClear: () => noopUnsubscribe,
    onUpdateState: () => noopUnsubscribe,
    webLinks: {
      setReady: async () => {},
      onOpen: () => noopUnsubscribe,
    },
    appActivation: {
      setReady: async () => {},
      complete: async () => {},
      onRequest: () => noopUnsubscribe,
    },
    onMenuAction(listener: (action: string) => void) {
      menuListeners.add(listener);
      return () => {
        menuListeners.delete(listener);
      };
    },
    preview: {
      onStateChange: () => noopUnsubscribe,
      onOpenLink: () => noopUnsubscribe,
      onPointerEvent: () => noopUnsubscribe,
      onTunnelAccessRequest: () => noopUnsubscribe,
      setAnnotationTheme: async () => {},
      setForwardedShortcuts: async () => {},
    },
  };
  return { desktopBridge, menuListeners };
}
