import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ScopedThreadRef,
  type ServerSettings,
} from "@t3tools/contracts";
import { FolderLockIcon, LockIcon, Settings2Icon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";

import { ComposerControl, ComposerControlIcon } from "../web/src/components/chat/ComposerControl";
import { modelChipPartClassName } from "./ModelChip";
import { useComposerMenuProps } from "../web/src/components/chat/composerEventScope";
import {
  type TraitsSelectionInput,
  useTraitsSelection,
} from "../web/src/components/chat/TraitsPicker";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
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
import { useEnvironmentScopeDenied } from "../web/src/state/session";
import { useThreadShell } from "../web/src/state/entities";
import { threadEnvironment } from "../web/src/state/threads";
import { useAtomCommand } from "../web/src/state/use-atom-command";
import { useOrchestrationCommand } from "../web/src/state/use-orchestration-command";
import {
  AUTO_EFFORT,
  clampLevel,
  type EffortLockLayer,
  effortDefaultLevel,
  effortLockState,
  effortOptionValue,
  isEffortPick,
  modelEffortChoicesFor,
  projectDefaultLevel,
  supportsAutoEffort,
  threadLockLevel,
  withEffortPick,
  withThreadLock,
  withThreadUnlock,
} from "./thinkingEffort.ts";

type EffortSettings = {
  readonly slubEffortManualLocksThread?: boolean;
  readonly slubEffortProjectLocks?: Readonly<Record<string, string>>;
  readonly slubEffortProjectDefaults?: Readonly<Record<string, string>>;
  readonly slubEffortAppDefault?: string;
};

const DEFAULT_ICONS: Record<EffortLockLayer, typeof LockIcon> = {
  thread: LockIcon,
  project: FolderLockIcon,
  app: Settings2Icon,
};
const INHERIT = "inherit";

function EffortRow({ value, label }: { value: string; label: string }) {
  return (
    <MenuRadioItem value={value} closeOnClick>
      <span className="flex items-center gap-2">
        <span className="flex-1">{label}</span>
        <MenuRadioItemIndicator />
      </span>
    </MenuRadioItem>
  );
}

function EffortDefaultMenu(props: {
  layer: EffortLockLayer;
  label: string;
  value: string | null;
  levels: readonly string[];
  disabled?: boolean | undefined;
  onChange: (value: string | null) => void;
}) {
  const gt = useGT();
  const Icon = DEFAULT_ICONS[props.layer];
  const choices =
    props.value !== null && !props.levels.includes(props.value)
      ? [...props.levels, props.value]
      : props.levels;
  const valueLabel = (value: string) =>
    value === INHERIT ? gt("Inherit") : value === AUTO_EFFORT ? gt("Auto") : value;
  return (
    <MenuSub>
      <MenuSubTrigger disabled={props.disabled}>
        <Icon aria-hidden="true" />
        <span className="min-w-0 wrap-anywhere">{props.label}</span>
        <span className="ms-auto shrink-0 text-xs text-muted-foreground">
          {valueLabel(props.value ?? INHERIT)}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup className="min-w-32">
        <MenuRadioGroup
          aria-label={props.label}
          value={props.value ?? INHERIT}
          onValueChange={(value) => props.onChange(value === INHERIT ? null : String(value))}
        >
          {props.layer !== "app" && <EffortRow value={INHERIT} label={valueLabel(INHERIT)} />}
          {choices.map((level) => (
            <EffortRow key={level} value={level} label={valueLabel(level)} />
          ))}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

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
  const settingsDenied = useEnvironmentScopeDenied(props.environmentId, AuthSettingsWriteScope);
  const threadDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const updateSettings = useAtomCommand(
    serverEnvironment.updateSettings,
    "change thinking default",
  );

  if (!supportsAutoEffort(driver)) return null;

  // A server thread's lock lives on the thread; a new thread's lock waits in its draft.
  const threadSelection = isServer
    ? (props.threadSelection ?? shell?.modelSelection ?? null)
    : props.selection;
  const projectDefault = projectDefaultLevel(settings, projectId);
  const appDefault = effortDefaultLevel(settings.slubEffortAppDefault) ?? AUTO_EFFORT;
  const lock = effortLockState({ thread: threadSelection, projectDefault, appDefault });
  const threadLock = threadLockLevel(threadSelection);
  const pickValue = isEffortPick(props.selection)
    ? effortOptionValue(props.selection, driver)
    : undefined;
  const pick = typeof pickValue === "string" ? pickValue : null;
  const choices = modelEffortChoicesFor(props.models, props.model, driver);
  const levels = [AUTO_EFFORT, ...choices.available];
  const manualLocks = settings.slubEffortManualLocksThread === true;

  // A level above the user's effort cap runs as the nearest level left, so it shows as that one.
  const nextMode = clampLevel(pick ?? lock?.level ?? AUTO_EFFORT, choices.available);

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
  const setProjectDefault = (level: string | null) => {
    if (projectId === null) return;
    void updateSettings({
      environmentId: props.environmentId,
      input: { patch: { slubEffortProjectDefaults: { [projectId]: level ?? "" } } as never },
    });
  };
  const setAppDefault = (level: string | null) => {
    void updateSettings({
      environmentId: props.environmentId,
      input: { patch: { slubEffortAppDefault: level ?? AUTO_EFFORT } as never },
    });
  };
  const choose = (level: string) => {
    if (manualLocks) {
      setThreadLock(level);
      return;
    }
    const base = isServer ? withThreadLock(props.selection, driver, null) : props.selection;
    useComposerDraftStore
      .getState()
      .setModelSelection(draftTarget, withEffortPick(base, driver, level), {
        explicit: true,
        replaceOptions: true,
      });
  };

  const modeLabel = (level: string) => (level === AUTO_EFFORT ? gt("Auto") : level);
  const scopeLabel = {
    thread: gt("Thread default"),
    project: gt("Project default"),
    app: gt("App default"),
  };
  const pickScope = manualLocks ? scopeLabel.thread : gt("Next message");
  const chipTooltip =
    pick !== null
      ? gt("Next message: {level}", { level: modeLabel(pick) })
      : lock?.layer === "thread"
        ? gt("Thread default: {level}", { level: modeLabel(nextMode) })
        : lock?.layer === "project"
          ? gt("Project default: {level}", { level: modeLabel(nextMode) })
          : gt("App default: {level}", { level: modeLabel(nextMode) });
  const shownLock =
    pick === null && (lock?.layer !== "app" || nextMode !== AUTO_EFFORT) ? lock : null;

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
                  data-effort-lock={shownLock?.layer ?? (pick !== null ? "next" : "auto")}
                  className={cn("px-1.5", modelChipPartClassName)}
                />
              }
            />
          }
        >
          {shownLock ? (
            <ComposerControlIcon icon={DEFAULT_ICONS[shownLock.layer]} size={size} />
          ) : null}
          <span data-composer-control-label>{modeLabel(nextMode)}</span>
        </TooltipTrigger>
        <TooltipPopup side="top" className="max-w-72">
          {gt("Thinking level")} · {chipTooltip}
        </TooltipPopup>
      </Tooltip>
      <MenuPopup align="start" side="top" width="content" {...menuProps}>
        <div className="flex items-end gap-1">
          <MenuGroup className="min-w-24 grow shrink-0">
            <MenuGroupLabel>{pickScope}</MenuGroupLabel>
            <MenuRadioGroup
              value={nextMode}
              onValueChange={(value) => choose(String(value))}
              aria-label={pickScope}
              disabled={traits.modelIsUnavailable || threadDenied}
            >
              {levels.map((level) => (
                <EffortRow key={level} value={level} label={modeLabel(level)} />
              ))}
            </MenuRadioGroup>
          </MenuGroup>
          <div className="flex min-w-0 flex-col border-s border-border/70 ps-1">
            <EffortDefaultMenu
              layer="app"
              label={scopeLabel.app}
              value={appDefault}
              levels={levels}
              disabled={settingsDenied}
              onChange={setAppDefault}
            />
            {projectId !== null && (
              <EffortDefaultMenu
                layer="project"
                label={scopeLabel.project}
                value={projectDefault}
                levels={levels}
                disabled={settingsDenied}
                onChange={setProjectDefault}
              />
            )}
            <EffortDefaultMenu
              layer="thread"
              label={scopeLabel.thread}
              value={threadLock}
              levels={levels}
              disabled={traits.modelIsUnavailable || threadDenied}
              onChange={setThreadLock}
            />
          </div>
        </div>
        <ThinkingHelp />
      </MenuPopup>
    </Menu>
  );
}

function ThinkingHelp() {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mt-1 max-w-72 border-t border-border/70 pt-1">
      <p className="px-2 pt-1 text-xs text-muted-foreground">
        {gt("Auto adjusts thinking time to the task.")}
      </p>
      {expanded ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {gt(
            "Lower levels can answer faster. Higher levels give the same model more time to think. Switching models may carry over a summary that leaves out details.",
          )}
        </p>
      ) : null}
      <MenuItem
        closeOnClick={false}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? gt("Show less") : gt("Learn more")}
      </MenuItem>
    </div>
  );
}

const LOCK_SETTING_KEYS = [
  "slubEffortManualLocksThread",
] as unknown as readonly (keyof ServerSettings)[];

/** Off by default: a picked thinking level applies to the next message only. */
export function SlubEffortLockSetting() {
  const gt = useGT();
  const title = gt("Manual level locks for the thread");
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
      title={title}
      description={gt(
        "Use the thinking level you pick in the composer as the thread default. Turn this off to apply each pick to the next message only.",
      )}
      control={
        <ScopedSwitch
          settingKeys={LOCK_SETTING_KEYS}
          checked={settings.slubEffortManualLocksThread === true}
          onCheckedChange={(checked) =>
            updateSettings({ slubEffortManualLocksThread: Boolean(checked) })
          }
          aria-label={title}
        />
      }
    />
  );
}
