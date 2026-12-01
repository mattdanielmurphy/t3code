import type { EnvironmentId, ServerSettings } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { EraserIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { FreshSessionRow } from "../web/src/components/chat/V2LifecycleRow";
import { TimelineSystemDivider } from "../web/src/components/chat/TimelineSystemDivider";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import { ScopedSwitch } from "../web/src/components/settings/ScopedSwitch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../web/src/components/settings/useScopedSettings";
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
import { DEFAULT_IDLE_MINUTES } from "./chainRotationContract.ts";
import type { SlubChainSeedResult, SlubRotationMark } from "./chainRotationContract.ts";
import { fetchChainSeed, undoChainRotation } from "./chainRotationStore.ts";

const SETTING_KEYS = ["chainRotationEnabled"] as unknown as readonly (keyof ServerSettings)[];

type SeedState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly result: SlubChainSeedResult };

function SeedDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly runId: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [state, setState] = useState<SeedState>({ status: "loading" });
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const { environmentId, threadId, runId, onClose } = props;

  // Fetches the seed from the server when the dialog opens; it is not on the thread snapshot.
  useEffect(() => {
    let cancelled = false;
    void fetchChainSeed({ environmentId, threadId, runId }).then((outcome) => {
      if (cancelled) return;
      setState(
        outcome.ok
          ? { status: "ready", result: outcome.value }
          : { status: "error", message: outcome.message },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, threadId, runId]);

  const undo = async () => {
    setUndoing(true);
    setUndoError(null);
    const outcome = await undoChainRotation({ environmentId, threadId, runId });
    if (outcome.ok) {
      onClose();
      return;
    }
    setUndoError(outcome.message);
    setUndoing(false);
  };

  const result = state.status === "ready" ? state.result : null;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt("New session from summary")}</DialogTitle>
          <DialogDescription>
            {gt(
              "The thread sat idle for a while, so this message started a fresh agent session. It was given this text first.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {state.status === "loading" ? (
            <p className="text-muted-foreground text-sm" role="status">
              {gt("Loading the summary…")}
            </p>
          ) : state.status === "error" ? (
            <p className="text-destructive-foreground text-sm">
              {gt("Could not load the summary.")} {state.message}
            </p>
          ) : result?.seed ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{result.seed}</p>
          ) : (
            <p className="text-muted-foreground text-sm">
              {gt("The summary is no longer stored.")}
            </p>
          )}
          {result?.undone ? (
            <p className="mt-3 text-muted-foreground text-xs">
              {gt("Undone: the message was sent again on the earlier session.")}
            </p>
          ) : null}
          {undoError ? (
            <p className="mt-3 text-destructive-foreground text-sm">{undoError}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {result?.canUndo ? (
            <Button variant="outline" disabled={undoing} onClick={() => void undo()}>
              {undoing ? gt("Undoing…") : gt("Undo")}
            </Button>
          ) : null}
          <DialogClose render={<Button variant="outline" />}>{gt("Close")}</DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * The divider above a message that started a fresh session. A plain `/clear` keeps the upstream
 * "New session" row; a session started from the thread summary says so and opens the seed.
 */
export function SlubFreshSessionRow(props: {
  readonly item: {
    readonly runId: string | null;
    readonly slubRotation?: SlubRotationMark | undefined;
  };
  readonly environmentId: EnvironmentId;
  readonly threadId: string | null;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const { runId, slubRotation } = props.item;
  if (slubRotation === undefined) return <FreshSessionRow />;
  const canOpen = runId !== null && props.threadId !== null;
  return (
    <>
      <TimelineSystemDivider
        label={gt("New session · from summary")}
        icon={EraserIcon}
        {...(canOpen
          ? {
              actionLabel: gt("Show the summary this session started from"),
              onAction: () => setOpen(true),
            }
          : {})}
      />
      {open && runId !== null && props.threadId !== null ? (
        <SeedDialog
          environmentId={props.environmentId}
          threadId={props.threadId}
          runId={runId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The on/off switch in Settings, on by default. */
export function SlubChainRotationSetting() {
  const gt = useGT();
  const settings = useScopedSettings() as unknown as { readonly chainRotationEnabled?: boolean };
  const updateSettings = useUpdateScopedSettings() as unknown as (patch: {
    readonly chainRotationEnabled: boolean;
  }) => void;
  const title = gt("Fresh session after a long idle");
  return (
    <SettingsRow
      serverScoped
      settingKeys={SETTING_KEYS}
      title={title}
      description={gt(
        "When you message a thread that has sat idle for over {idle} minutes and holds a lot of context, start a new agent session from the thread summary instead of resuming the old one. The divider lets you see the summary and undo.",
        { idle: DEFAULT_IDLE_MINUTES },
      )}
      control={
        <ScopedSwitch
          settingKeys={SETTING_KEYS}
          checked={settings.chainRotationEnabled !== false}
          onCheckedChange={(checked) => updateSettings({ chainRotationEnabled: Boolean(checked) })}
          aria-label={title}
        />
      }
    />
  );
}
