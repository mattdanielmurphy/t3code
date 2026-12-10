import { useEffect, useState } from "react";

declare global {
  interface Window {
    slubBottomBar?: {
      isPresent: () => Promise<boolean>;
      context?: (reading: ContextReading | null) => Promise<boolean>;
    };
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

type ContextReading = { readonly used: number; readonly expected?: number };

export function useBottomBarContext(
  usage: {
    usedPercentage: number | null;
    maxTokens?: number | null | undefined;
    autoCompactThreshold?: number | null | undefined;
  } | null,
) {
  const [forwarded, setForwarded] = useState(false);
  const used = usage?.usedPercentage ?? null;
  const maximum = usage?.maxTokens ?? 0;
  const compact = usage?.autoCompactThreshold ?? 0;
  const expected = compact > 0 && compact < maximum ? (100 * compact) / maximum : undefined;

  useEffect(() => {
    const writeContext = window.slubBottomBar?.context;
    if (!writeContext) return;
    let disposed = false;
    const reading =
      used === null ? null : { used, ...(expected === undefined ? {} : { expected }) };
    const publish = async () => {
      try {
        const ok = await writeContext(reading);
        if (!disposed && document.hasFocus()) setForwarded(ok && reading !== null);
      } catch {
        if (!disposed) setForwarded(false);
      }
    };
    void publish();
    window.addEventListener("focus", publish);
    const timer = setInterval(() => {
      if (document.hasFocus()) void publish();
    }, 3_000);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", publish);
    };
  }, [used, expected]);

  return used !== null && forwarded;
}
