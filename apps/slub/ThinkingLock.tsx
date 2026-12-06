import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ScopedThreadRef,
  ServerSettings,
} from "@t3tools/contracts";
import { FolderLockIcon, LockIcon, LockOpenIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { SyntheticEvent } from "react";

import { ComposerControl, ComposerControlIcon } from "../web/src/components/chat/ComposerControl";
import { modelChipPartClassName } from "./ModelChip";
import { useComposerMenuProps } from "../web/src/components/chat/composerEventScope";
import {
  type TraitsSelectionInput,
  useTraitsSelection,
} from "../web/src/components/chat/TraitsPicker";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../web/src/components/ui/menu";
import { ScopedSwitch } from "../web/src/components/settings/ScopedSwitch";
import { SettingsRow } from "../web/src/components/settings/settingsLayout";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../web/src/components/settings/useScopedSettings";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import {
  type DraftId,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../web/src/composerDraftStore";
import { useEnvironmentSettings } from "../web/src/hooks/useSettings";
import { cn } from "../web/src/lib/utils";
import { serverEnvironment } from "../web/src/state/server";
import { useThreadShell } from "../web/src/state/entities";
import { threadEnvironment } from "../web/src/state/threads";
import { useAtomCommand } from "../web/src/state/use-atom-command";
import { useOrchestrationCommand } from "../web/src/state/use-orchestration-command";
import {
  AUTO_EFFORT,
  type EffortLockLayer,
  effortLockState,
  effortOptionValue,
  isEffortPick,
  lockRowState,
  modelEffortChoicesFor,
  nextLockStep,
  projectLockLevel,
  supportsAutoEffort,
  threadLockLevel,
  withEffortPick,
  withThreadLock,
  withThreadUnlock,
} from "./thinkingEffort.ts";

type EffortSettings = {
  readonly slubEffortManualLocksThread?: boolean;
  readonly slubEffortProjectLocks?: Readonly<Record<string, string>>;
};

function LockGlyph(props: { layer: EffortLockLayer; size: "sm" | "xs" }) {
  return (
    <ComposerControlIcon
      icon={props.layer === "thread" ? LockIcon : FolderLockIcon}
      size={props.size}
    />
  );
}

/** Keeps a press on the row's lock button from also choosing the row. */
const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * The composer's thinking level: Auto (a small model picks per message), a level for the next
 * message only, or a lock for this thread or this project. Locks only change here, by a person.
 */
export function ThinkingLock(props: {
  environmentId: EnvironmentId;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null | undefined;
  driver: string;
  model: string;
  models: Parameters<typeof modelEffortChoicesFor>[0];
  selection: ModelSelection;
  threadSelection: ModelSelection | null | undefined;
  size: "sm" | "xs";
  traits: TraitsSelectionInput;
}) {
  const { driver, size } = props;
  const gt = useGT();
  const menuProps = useComposerMenuProps();
  const traits = useTraitsSelection(props.traits);
  const settings = useEnvironmentSettings(props.environmentId) as unknown as EffortSettings;
  const isServer = props.routeKind === "server";
  const shell = useThreadShell(isServer ? props.routeThreadRef : null);
  const draftSession = useComposerDraftStore((store) =>
    !isServer && props.draftId ? (store.draftThreadsByThreadKey[props.draftId] ?? null) : null,
  );
  const draftTarget = isServer ? props.routeThreadRef : (props.draftId ?? props.routeThreadRef);
  const draft = useComposerThreadDraft(draftTarget);
  const projectId: ProjectId | null = shell?.projectId ?? draftSession?.projectId ?? null;
  const setThreadSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    label: "change thinking lock",
  });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, "change project lock");

  if (!supportsAutoEffort(driver)) return null;

  // A server thread's lock lives on the thread; a new thread's lock waits in its draft.
  const threadSelection = isServer
    ? (props.threadSelection ?? shell?.modelSelection ?? null)
    : props.selection;
  const projectLock = projectLockLevel(settings.slubEffortProjectLocks, projectId);
  const lock = effortLockState({ thread: threadSelection, projectLock });
  const threadLock = threadLockLevel(threadSelection);
  const pickValue = isEffortPick(props.selection)
    ? effortOptionValue(props.selection, driver)
    : undefined;
  const pick = typeof pickValue === "string" ? pickValue : null;
  const choices = modelEffortChoicesFor(props.models, props.model, driver);
  const levels = [...choices.available];
  const manualLocks = settings.slubEffortManualLocksThread === true;
  // What the next message runs at: its own pick, else the lock, else Auto.
  const nextMode = pick ?? lock?.level ?? AUTO_EFFORT;
  const pickedLevel = pick !== null && pick !== AUTO_EFFORT ? pick : null;

  const releasePick = () => {
    const held = draft.activeProvider ? draft.modelSelectionByProvider[draft.activeProvider] : null;
    if (!held) return;
    if (isServer)
      useComposerDraftStore.getState().releaseModelSelection(props.routeThreadRef, held);
    else
      useComposerDraftStore
        .getState()
        .setModelSelection(draftTarget, withThreadLock(held, driver, threadLock), {
          explicit: true,
          replaceOptions: true,
        });
  };
  const setThreadLock = (level: string | null) => {
    if (isServer) {
      const base = threadSelection ?? props.selection;
      void setThreadSelection({
        environmentId: props.environmentId,
        input: {
          threadId: props.routeThreadRef.threadId,
          modelSelection:
            level === null ? withThreadUnlock(base, driver) : withThreadLock(base, driver, level),
        },
      });
      // A level waiting for the next message is replaced by the lock.
      releasePick();
      return;
    }
    useComposerDraftStore
      .getState()
      .setModelSelection(draftTarget, withThreadLock(props.selection, driver, level), {
        explicit: true,
        replaceOptions: true,
      });
  };
  const setProjectLock = (level: string | null) => {
    if (projectId === null) return;
    // Settings patches merge, so unlocking writes Auto rather than removing the key.
    void updateSettings({
      environmentId: props.environmentId,
      input: { patch: { slubEffortProjectLocks: { [projectId]: level ?? AUTO_EFFORT } } as never },
    });
  };
  const pickNext = (level: string) => {
    useComposerDraftStore
      .getState()
      .setModelSelection(draftTarget, withEffortPick(props.selection, driver, level), {
        explicit: true,
        replaceOptions: true,
      });
  };
  const choose = (level: string) => {
    if (level === AUTO_EFFORT) {
      // Auto clears this thread's lock. Under a project lock, Auto runs the next message only.
      if (threadLock !== null) setThreadLock(null);
      if (projectLock !== null) pickNext(AUTO_EFFORT);
      else if (threadLock === null) releasePick();
      return;
    }
    // A new thread's draft holds one selection, so a level picked under its lock moves the lock.
    if (manualLocks || (!isServer && threadLock !== null)) setThreadLock(level);
    else pickNext(level);
  };
  const pressLock = (level: string) => {
    const step = nextLockStep(
      level,
      { thread: threadLock, project: projectLock },
      projectId !== null,
    );
    if (step.thread !== undefined) setThreadLock(step.thread);
    if (step.project !== undefined) setProjectLock(step.project);
  };

  const backTo =
    lock === null
      ? gt("Auto")
      : lock.layer === "thread"
        ? gt("the thread's {level} lock", { level: lock.level })
        : gt("the project's {level} lock", { level: lock.level });
  const chipTooltip =
    pickedLevel !== null
      ? gt("{level} for your next message only, then back to {backTo}.", {
          level: pickedLevel,
          backTo,
        })
      : pick === AUTO_EFFORT && lock?.layer === "project"
        ? gt("Auto for your next message only, then back to {backTo}.", { backTo })
        : lock?.layer === "thread"
          ? gt("Locked to {level} for this thread. Choose Auto to unlock.", { level: lock.level })
          : lock?.layer === "project"
            ? gt(
                "Locked to {level} for every thread in this project. Click the lock in this menu to unlock.",
                { level: lock.level },
              )
            : gt(
                "Auto: a small model picks the thinking level for each message. Pick a level for the next message, or lock one.",
              );
  const shownLock = pick === null ? lock : null;

  const lockTooltip = (level: string) => {
    const state = lockRowState(level, { thread: threadLock, project: projectLock });
    const now =
      state === "thread"
        ? gt("Locked for this thread.")
        : state === "project"
          ? gt("Locked for this project.")
          : gt("Not locked.");
    const next =
      state === "off"
        ? gt("Click to lock {level} for this thread.", { level })
        : state === "thread" && projectId !== null
          ? gt("Click to lock it for every thread in this project instead.")
          : gt("Click to unlock.");
    return `${now} ${next} ${gt("Each click steps: off, this thread, this project, off.")}`;
  };

  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ComposerControl
                  size={size}
                  data-composer-shortcut="composer.effort"
                  aria-label={gt("Thinking level")}
                  data-effort-lock={shownLock?.layer ?? (pickedLevel !== null ? "next" : "auto")}
                  className={cn("px-1.5", modelChipPartClassName)}
                />
              }
            />
          }
        >
          {shownLock ? <LockGlyph layer={shownLock.layer} size={size} /> : null}
          <span data-composer-control-label>{pickedLevel ?? shownLock?.level ?? gt("Auto")}</span>
        </TooltipTrigger>
        <TooltipPopup side="top" className="max-w-72">
          {chipTooltip}
        </TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" className="min-w-40" {...menuProps}>
        <MenuRadioGroup
          value={nextMode}
          onValueChange={(value) => choose(String(value))}
          aria-label={gt("Thinking level")}
        >
          <MenuRadioItem value={AUTO_EFFORT} closeOnClick disabled={traits.modelIsUnavailable}>
            <span className="flex items-center gap-2">
              <span className="flex-1">{gt("Auto")}</span>
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
          {levels.map((level) => {
            const state = lockRowState(level, { thread: threadLock, project: projectLock });
            const Icon =
              state === "thread" ? LockIcon : state === "project" ? FolderLockIcon : LockOpenIcon;
            return (
              <MenuRadioItem
                key={level}
                value={level}
                closeOnClick
                disabled={traits.modelIsUnavailable}
                className="group/effort-row"
              >
                <span className="flex items-center gap-2">
                  <span className="flex-1">{level}</span>
                  <MenuRadioItemIndicator />
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          data-effort-lock-button={state}
                          aria-label={lockTooltip(level)}
                          onPointerDown={stop}
                          onPointerUp={stop}
                          onMouseDown={stop}
                          onMouseUp={stop}
                          onKeyDown={stop}
                          onClick={(event) => {
                            event.stopPropagation();
                            event.preventDefault();
                            pressLock(level);
                          }}
                          className={cn(
                            "-me-1 flex size-6 items-center justify-center rounded-sm transition-opacity hover:bg-foreground/10 focus-visible:opacity-100",
                            state === "off"
                              ? "text-muted-foreground opacity-0 group-hover/effort-row:opacity-100 group-data-[highlighted]/effort-row:opacity-100"
                              : "text-foreground opacity-100",
                          )}
                        />
                      }
                    >
                      <Icon className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipPopup side="right" className="max-w-64">
                      {lockTooltip(level)}
                    </TooltipPopup>
                  </Tooltip>
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

const LOCK_SETTING_KEYS = [
  "slubEffortManualLocksThread",
] as unknown as readonly (keyof ServerSettings)[];

/** Off by default: a picked thinking level applies to the next message only. */
export function SlubEffortLockSetting() {
  const settings = useScopedSettings() as unknown as {
    readonly slubEffortManualLocksThread?: boolean;
  };
  const updateSettings = useUpdateScopedSettings() as unknown as (patch: {
    readonly slubEffortManualLocksThread: boolean;
  }) => void;
  return (
    <SettingsRow
      serverScoped
      settingKeys={LOCK_SETTING_KEYS}
      title="Manual level locks for the thread"
      description="When on, picking a thinking level in the composer locks it for that thread. When off, a picked level applies to the next message only, then the thread goes back to Auto (or its lock)."
      control={
        <ScopedSwitch
          settingKeys={LOCK_SETTING_KEYS}
          checked={settings.slubEffortManualLocksThread === true}
          onCheckedChange={(checked) =>
            updateSettings({ slubEffortManualLocksThread: Boolean(checked) })
          }
          aria-label="Manual level locks for the thread"
        />
      }
    />
  );
}
