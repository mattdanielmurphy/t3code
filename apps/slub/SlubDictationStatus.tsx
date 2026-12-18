import { useEffect, useState } from "react";
import { useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "../web/src/components/ui/button";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { checkSlubDictation, type SlubDictationHealth } from "./slubDictationHealth";

/**
 * Settings → Voice, under "Transcribe with" while Slub Dictation is chosen: whether the shared
 * relay answers. It holds the speech keys, so a failure here is the one thing to check.
 */
export function SlubDictationStatus() {
  const [attempt, setAttempt] = useState(0);
  // A new key starts a fresh check, shown as "Checking…" from its first render.
  return <SlubDictationCheck key={attempt} onRetry={() => setAttempt((count) => count + 1)} />;
}

function SlubDictationCheck({ onRetry }: { onRetry: () => void }) {
  const gt = useGT();
  const [health, setHealth] = useState<SlubDictationHealth | "checking">("checking");
  useEffect(() => {
    const controller = new AbortController();
    void checkSlubDictation(controller.signal).then((result) => {
      if (!controller.signal.aborted) setHealth(result);
    });
    return () => controller.abort();
  }, []);
  const description =
    health === "checking"
      ? gt("Checking Slub Dictation…")
      : health.ok
        ? gt("Slub Dictation is ready. It holds the speech keys for every Slub app.")
        : health.reason === "offline"
          ? gt(
              "Slub Dictation can’t be reached right now. Recordings are kept and Apple Speech on this Mac fills in until it’s back.",
            )
          : gt(
              "Slub Dictation is up but its speech engine has no key. Recordings are kept and Apple Speech on this Mac fills in.",
            );
  return (
    <SettingsRow
      title={gt("Slub Dictation")}
      description={
        <span
          role="status"
          className={health !== "checking" && !health.ok ? "text-destructive" : undefined}
        >
          {description}
        </span>
      }
      control={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={gt("Check Slub Dictation again")}
          disabled={health === "checking"}
          onClick={onRetry}
        >
          <RefreshCwIcon aria-hidden className={health === "checking" ? "animate-spin" : ""} />
        </Button>
      }
    />
  );
}
