import { useGT } from "gt-react";
import { ArrowDownToLineIcon, RefreshCwIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "../web/src/components/ui/alert";
import { Button } from "../web/src/components/ui/button";
import { useSelfUpdate } from "./useSelfUpdate";
import { reloadWeb, useAvailableWebUpdate } from "./useWebUpdate";

/** The two actions never substitute for one another, even when both are ready. */
export function UpdateNotice() {
  const gt = useGT();
  const web = useAvailableWebUpdate();
  const { status, activeCount, presentation, install, readyMinutes: minutes } = useSelfUpdate();
  const waiting = status?.state === "waiting";
  if (!web && !waiting) return null;
  const title =
    minutes >= 60
      ? gt("App update ready · {hours}h {rest}m", {
          hours: Math.floor(minutes / 60),
          rest: minutes % 60,
        })
      : minutes > 0
        ? gt("App update ready · {minutes} min", { minutes })
        : gt("App update ready");
  const reason =
    status?.waitReason === "quit"
      ? gt("Waiting for Slub Code to reopen.")
      : activeCount === null || status?.waitReason === "unknown"
        ? gt("Waiting to confirm all threads have finished.")
        : activeCount > 0
          ? activeCount === 1
            ? gt("Waiting for 1 active thread.")
            : gt("Waiting for {count} active threads.", { count: activeCount })
          : status?.installQueued
            ? gt("Restart queued for the next idle check.")
            : gt("Restart now or leave Slub Code in the background.");
  return (
    <Alert variant="sidebar" role="status" controlAlignment="first-line">
      <ArrowDownToLineIcon />
      {web ? <AlertTitle>{gt("Interface update ready")}</AlertTitle> : null}
      {web ? (
        <AlertDescription>
          {gt("Running threads will continue.")}
          <div className="mt-1">
            <Button size="xs" variant="outline" onClick={reloadWeb}>
              <RefreshCwIcon />
              {gt("Reload interface")}
            </Button>
          </div>
        </AlertDescription>
      ) : null}
      {waiting ? <AlertTitle className={web ? "mt-1.5" : undefined}>{title}</AlertTitle> : null}
      {waiting ? (
        <AlertDescription>
          {reason}
          {!presentation?.disabled ? (
            <div className="mt-1">
              <Button size="xs" variant="outline" onClick={() => void install()}>
                <RefreshCwIcon />
                {gt("Restart app")}
              </Button>
            </div>
          ) : null}
        </AlertDescription>
      ) : null}
    </Alert>
  );
}
