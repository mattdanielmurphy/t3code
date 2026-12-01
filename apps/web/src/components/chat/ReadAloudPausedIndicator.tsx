import { useEffect, useState } from "react";
import { T } from "gt-react";
import { VolumeXIcon } from "lucide-react";
import { useClientSettings } from "../../hooks/useSettings";
import { autoReadPaused, snoozeReadAloud } from "../../readAloud";
import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

export function ReadAloudPausedIndicator() {
  const { readAloudSnoozedUntil: until } = useClientSettings();
  const [now, setNow] = useState(Date.now);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes the visible indicator when a timed snooze expires
  useEffect(() => {
    if (until === null || until === 0 || until <= Date.now()) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(until - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [until]);
  if (!autoReadPaused(until, now)) return null;
  return (
    <ComposerBanner.Root>
      <ComposerBanner.Content>
        <VolumeXIcon className="size-4" />
        <T>Auto-read paused</T>
        <Button size="sm" variant="ghost" onClick={() => snoozeReadAloud("resume")}>
          <T>Resume</T>
        </Button>
      </ComposerBanner.Content>
    </ComposerBanner.Root>
  );
}
