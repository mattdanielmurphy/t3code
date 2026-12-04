import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import type { ComposerEnterGuardNotice } from "./useComposerEnterGuard";

export function ComposerEnterGuardPill({ notice }: { notice: ComposerEnterGuardNotice | null }) {
  const gt = useGT();
  if (!notice) return null;
  return (
    <div
      key={notice.id}
      role="status"
      data-composer-enter-guard-pill="true"
      className={cn(
        "pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 max-w-[calc(100%-2rem)] -translate-x-1/2 truncate rounded-full border border-border/70 bg-background/90 px-3 py-1 text-xs text-muted-foreground backdrop-blur-sm",
        "transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none",
        notice.fading ? "opacity-0" : "opacity-100",
      )}
    >
      {notice.reason === "chord"
        ? gt("Held back: another key was pressed with Enter. Enter again to send.")
        : gt("Held back: looked unfinished. Enter again to send.")}
    </div>
  );
}
