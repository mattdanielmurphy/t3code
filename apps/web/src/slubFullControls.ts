import * as Schema from "effect/Schema";
import { isAlphaWindow } from "../../slub/useWebUpdate";
import { useLocalStorage } from "./hooks/useLocalStorage";

const SLUB_BUILD: boolean = false;

export function supportsSlubFullControls() {
  return SLUB_BUILD && typeof window !== "undefined" && window.desktopBridge !== undefined;
}

export function useSlubFullControlsPreference() {
  const alpha = typeof window !== "undefined" && isAlphaWindow();
  return useLocalStorage(
    alpha ? "slub:alpha-full-controls" : "slub:full-controls",
    false,
    Schema.Boolean,
  );
}

export function useSlubFullControls(): boolean {
  const [showFullControls] = useSlubFullControlsPreference();
  return !supportsSlubFullControls() || showFullControls;
}
