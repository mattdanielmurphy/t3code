import type { ServerSettings } from "@t3tools/contracts";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { ScopedSwitch } from "../web/src/components/settings/ScopedSwitch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../web/src/components/settings/useScopedSettings";
import { MIN_SUMMARY_TURNS } from "./threadSummaryContract.ts";
import { closeThreadSummary, useThreadSummaryView } from "./threadSummaryStore.ts";

const SETTING_KEYS = ["threadSummariesEnabled"] as unknown as readonly (keyof ServerSettings)[];

/** Mounted once; the thread menu's Summary item opens it. */
export function ThreadSummaryHost() {
  const view = useThreadSummaryView();
  if (view.status === "closed") return null;
  const result = view.status === "ready" ? view.result : null;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : closeThreadSummary())}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Summary</DialogTitle>
          <DialogDescription>{view.title}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {view.status === "loading" ? (
            <p className="text-muted-foreground text-sm" role="status">
              Loading the summary…
            </p>
          ) : view.status === "error" ? (
            <p className="text-destructive-foreground text-sm">
              Could not load the summary. {view.message}
            </p>
          ) : result?.summary ? (
            <div className="flex flex-col gap-3">
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{result.summary.text}</p>
              <p className="text-muted-foreground text-xs">
                Covers {result.summary.turnCount} turns, updated{" "}
                {new Date(result.summary.updatedAt).toLocaleString()}.
              </p>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              {result?.enabled === false
                ? "Thread summaries are off. Turn them on in Settings, under Threads."
                : `No summary yet. A thread gets one after ${MIN_SUMMARY_TURNS} turns, and it updates each time a turn finishes.`}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** The on/off switch in Settings, on by default. */
export function SlubThreadSummarySetting() {
  const settings = useScopedSettings() as unknown as { readonly threadSummariesEnabled?: boolean };
  const updateSettings = useUpdateScopedSettings() as unknown as (patch: {
    readonly threadSummariesEnabled: boolean;
  }) => void;
  return (
    <SettingsRow
      serverScoped
      settingKeys={SETTING_KEYS}
      title="Thread summaries"
      description={`Keeps a short running summary of each thread, updated with the text-generation model when a turn finishes. Skips threads under ${MIN_SUMMARY_TURNS} turns. Agents read it with the thread read tool.`}
      control={
        <ScopedSwitch
          settingKeys={SETTING_KEYS}
          checked={settings.threadSummariesEnabled !== false}
          onCheckedChange={(checked) =>
            updateSettings({ threadSummariesEnabled: Boolean(checked) })
          }
          aria-label="Thread summaries"
        />
      }
    />
  );
}
