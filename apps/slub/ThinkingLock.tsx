import type { EnvironmentId, ModelSelection, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { FolderLockIcon, GlobeLockIcon, LockIcon, LockOpenIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { ComposerControl, ComposerControlIcon } from "../web/src/components/chat/ComposerControl";
import { useComposerMenuProps } from "../web/src/components/chat/composerEventScope";
import { SettingsScopeProvider } from "../web/src/components/settings/SettingsScopeContext";
import { useSettingsProjectGroups } from "../web/src/components/settings/useSettingsProjectGroups";
import { useUpdateScopedSettings } from "../web/src/components/settings/useScopedSettings";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../web/src/components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import {
  type DraftId,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../web/src/composerDraftStore";
import { useEnvironmentSettings } from "../web/src/hooks/useSettings";
import { useProject, useThreadShell } from "../web/src/state/entities";
import { threadEnvironment } from "../web/src/state/threads";
import { useOrchestrationCommand } from "../web/src/state/use-orchestration-command";
import {
  AUTO_EFFORT,
  type EffortLockLayer,
  effortLockLayer,
  effortOptionValue,
  modelEffortChoicesFor,
  resolveAutoEffort,
  supportsAutoEffort,
  withEffortMode,
} from "./thinkingEffort.ts";

type Layer = EffortLockLayer;

/** Writes one default layer once, from inside the settings scope that layer belongs to. */
function DefaultWriter(props: { selection: ModelSelection | null; onDone: () => void }) {
  const update = useUpdateScopedSettings();
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    update({ defaultModelSelection: props.selection });
    props.onDone();
  });
  return null;
}

function LockIconFor(props: { layer: Layer | null; size: "sm" | "xs" }) {
  const icon =
    props.layer === "thread"
      ? LockIcon
      : props.layer === "project"
        ? FolderLockIcon
        : props.layer === "global"
          ? GlobeLockIcon
          : LockOpenIcon;
  return <ComposerControlIcon icon={icon} size={props.size} />;
}

/**
 * Sits beside the effort picker: previews what Auto will pick for the prompt being typed, and
 * locks or unlocks the thinking level for this thread, this project or all projects.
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
}) {
  const { driver, size } = props;
  const gt = useGT();
  const menuProps = useComposerMenuProps();
  const settings = useEnvironmentSettings(props.environmentId);
  const groups = useSettingsProjectGroups();
  const isServer = props.routeKind === "server";
  const shell = useThreadShell(isServer ? props.routeThreadRef : null);
  const draftSession = useComposerDraftStore((store) =>
    !isServer && props.draftId ? (store.draftThreadsByThreadKey[props.draftId] ?? null) : null,
  );
  const draft = useComposerThreadDraft(
    isServer ? props.routeThreadRef : (props.draftId ?? props.routeThreadRef),
  );
  const projectId: ProjectId | null = shell?.projectId ?? draftSession?.projectId ?? null;
  const project = useProject(projectId ? { environmentId: props.environmentId, projectId } : null);
  const setModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    label: "change thinking lock",
  });
  const [write, setWrite] = useState<{
    layer: "project" | "global";
    selection: ModelSelection;
  } | null>(null);

  if (!supportsAutoEffort(driver)) return null;

  const resolved = resolveProjectSettings(settings, projectId, project ?? undefined);
  const globalDefault = settings.defaultModelSelection ?? null;
  const projectDefault =
    resolved.sources.defaultModelSelection === "project"
      ? resolved.settings.defaultModelSelection
      : null;
  const threadMode = isServer ? (props.threadSelection ?? shell?.modelSelection ?? null) : null;
  // A new thread starts from the defaults, so its mode is whatever the composer holds.
  const modeSelection = threadMode ?? props.selection;
  const lock = effortLockLayer({
    driver,
    thread: modeSelection,
    project: projectDefault,
    global: globalDefault,
  });
  const picked = effortOptionValue(props.selection, driver);
  const manual =
    typeof picked === "string" &&
    picked !== effortOptionValue(modeSelection, driver) &&
    picked !== AUTO_EFFORT;
  const choices = modelEffortChoicesFor(props.models, props.model, driver);
  const autoLevel = resolveAutoEffort({
    driver,
    // A preview from the fallback rules; the level a send gets is picked on the server.
    text: draft.prompt,
    available: choices.available,
    defaultLevel: choices.defaultLevel,
  });
  const showAuto = lock === null && !manual;
  const levelToLock = lock?.level ?? (manual ? picked : autoLevel?.level) ?? null;

  const project_ = projectId !== null && project !== null;
  const base = (existing: ModelSelection | null) =>
    existing && existing.instanceId === props.selection.instanceId ? existing : props.selection;
  const lockThread = (mode: string) => {
    if (!isServer) return;
    const target = withEffortMode(modeSelection, driver, mode);
    void setModelSelection({
      environmentId: props.environmentId,
      input: { threadId: props.routeThreadRef.threadId, modelSelection: target },
    });
    // A manual pick for the next prompt is replaced by the lock.
    const pick = draft.activeProvider ? draft.modelSelectionByProvider[draft.activeProvider] : null;
    if (pick) useComposerDraftStore.getState().releaseModelSelection(props.routeThreadRef, pick);
  };
  const lockLayer = (layer: "project" | "global", mode: string) =>
    setWrite({
      layer,
      selection: withEffortMode(
        base(layer === "project" ? projectDefault : globalDefault),
        driver,
        mode,
      ),
    });

  const tooltip =
    lock === null
      ? gt("Thinking level follows Auto. Lock a level for a thread, project or all projects.")
      : lock.layer === "thread"
        ? gt("Thinking level locked to {level} for this thread.", { level: lock.level })
        : lock.layer === "project"
          ? gt("Thinking level locked to {level} for this project.", { level: lock.level })
          : gt("Thinking level locked to {level} for all projects.", { level: lock.level });
  const projectGroup =
    projectId === null
      ? undefined
      : groups.find((group) =>
          group.memberProjects.some(
            (member) => member.environmentId === props.environmentId && member.id === projectId,
          ),
        );
  const projectLocked = projectDefault && effortLockLayerLevel(projectDefault, driver) !== null;
  const globalLocked = globalDefault && effortLockLayerLevel(globalDefault, driver) !== null;
  const threadLocked = lock !== null && isServer;

  return (
    <>
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <ComposerControl
                    size={size}
                    aria-label={gt("Thinking level lock")}
                    className="px-1.5"
                  />
                }
              />
            }
          >
            <LockIconFor layer={lock?.layer ?? null} size={size} />
            {showAuto && autoLevel && size === "sm" ? (
              <span data-composer-control-label className="text-muted-foreground">
                {gt("Auto · {level}", { level: autoLevel.level })}
              </span>
            ) : null}
          </TooltipTrigger>
          <TooltipPopup side="top">{tooltip}</TooltipPopup>
        </Tooltip>
        <MenuPopup align="start" {...menuProps}>
          {levelToLock !== null ? (
            <>
              {isServer ? (
                <MenuItem onClick={() => lockThread(levelToLock)}>
                  {gt("Lock {level} for this thread", { level: levelToLock })}
                </MenuItem>
              ) : null}
              {project_ && projectGroup ? (
                <MenuItem onClick={() => lockLayer("project", levelToLock)}>
                  {gt("Lock {level} for this project", { level: levelToLock })}
                </MenuItem>
              ) : null}
              <MenuItem onClick={() => lockLayer("global", levelToLock)}>
                {gt("Lock {level} for all projects", { level: levelToLock })}
              </MenuItem>
            </>
          ) : null}
          {threadLocked || projectLocked || globalLocked ? <MenuSeparator /> : null}
          {threadLocked ? (
            <MenuItem onClick={() => lockThread(AUTO_EFFORT)}>{gt("Unlock this thread")}</MenuItem>
          ) : null}
          {projectLocked && projectGroup ? (
            <MenuItem onClick={() => lockLayer("project", AUTO_EFFORT)}>
              {gt("Unlock this project")}
            </MenuItem>
          ) : null}
          {globalLocked ? (
            <MenuItem onClick={() => lockLayer("global", AUTO_EFFORT)}>
              {gt("Unlock all projects")}
            </MenuItem>
          ) : null}
        </MenuPopup>
      </Menu>
      {write ? (
        <SettingsScopeProvider
          search={
            write.layer === "project" && projectGroup ? { project: projectGroup.projectKey } : {}
          }
          onChange={() => undefined}
        >
          <DefaultWriter selection={write.selection} onDone={() => setWrite(null)} />
        </SettingsScopeProvider>
      ) : null}
    </>
  );
}

function effortLockLayerLevel(selection: ModelSelection, driver: string): string | null {
  const level = effortOptionValue(selection, driver);
  return typeof level === "string" && level !== AUTO_EFFORT ? level : null;
}
