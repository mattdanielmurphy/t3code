import { useEffect, useState } from "react";

declare global {
  interface Window {
    slubBottomBar?: { isPresent: () => Promise<boolean> };
  }
}

export function useBottomBarPresence() {
  const [present, setPresent] = useState(false);
  useEffect(() => {
    const bridge = window.slubBottomBar;
    if (!bridge) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      let next = false;
      try {
        next = (await bridge.isPresent()) === true;
      } catch {
        // An unavailable desktop bridge leaves the in-window fallback visible.
      }
      if (disposed) return;
      setPresent(next);
      timer = setTimeout(() => void check(), 3_000);
    };
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, []);
  return present;
}
