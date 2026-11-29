import { refreshTheme } from "../web/src/hooks/useTheme";
import { seedSlubTheme } from "./slubTheme";
import { useFirstRunDictation } from "./useFirstRunDictation";

try {
  // The page has already painted the standard theme by now, so repaint with the one just picked.
  if (seedSlubTheme(window.localStorage)) refreshTheme();
} catch {
  // Storage is unavailable: the standard theme stays.
}

export function SlubDictationBootstrap() {
  useFirstRunDictation();
  return null;
}
