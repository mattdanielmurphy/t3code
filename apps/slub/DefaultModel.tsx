import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useCallback } from "react";

import { Button } from "../web/src/components/ui/button";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../web/src/hooks/useSettings";
import { useStableCallback } from "../web/src/hooks/useStableCallback";
import { cn } from "../web/src/lib/utils";

// Stands in while there is no environment: it has no settings, so nothing reads as the default.
const NO_ENVIRONMENT = "slub-no-environment" as EnvironmentId;

export type SlubDefaultModel = {
  /** False when there is no environment to save to, so rows show no button. */
  readonly canSet: boolean;
  readonly isDefault: (instanceId: ProviderInstanceId, slug: string) => boolean;
  readonly setDefault: (instanceId: ProviderInstanceId, slug: string) => void;
};

/**
 * The model new threads start with is the server setting `defaultModelSelection` (the one
 * Settings → Project defaults edits). The picker reads and writes it through the same settings
 * command, so Settings, the picker and new threads always agree.
 */
export function useSlubDefaultModel(environmentId: EnvironmentId | null): SlubDefaultModel {
  const current = useEnvironmentSettings(
    environmentId ?? NO_ENVIRONMENT,
    (settings) => settings.defaultModelSelection ?? null,
  );
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const isDefault = useCallback(
    (instanceId: ProviderInstanceId, slug: string) =>
      current !== null && current.instanceId === instanceId && current.model === slug,
    [current],
  );
  const setDefault = useStableCallback((instanceId: ProviderInstanceId, slug: string) => {
    if (environmentId === null) return;
    updateSettings({ defaultModelSelection: { instanceId, model: slug } });
  });
  return { canSet: environmentId !== null, isDefault, setDefault };
}

/**
 * Right-hand side of a model row: a "Default" tag on the current default, and a "Set default"
 * button on every other row that appears on hover, highlight (arrow keys) or keyboard focus.
 */
export function SlubDefaultModelControls(props: {
  isDefault: boolean;
  disabled: boolean;
  onSetDefault: () => void;
}) {
  const gt = useGT();
  if (props.isDefault) {
    return (
      <SharedTooltipTrigger
        render={
          <span
            data-slub-default-model-tag="true"
            className="shrink-0 rounded border border-border/70 bg-message-action/16 px-1 py-px text-3xs font-medium uppercase leading-none tracking-wide text-muted-foreground"
          >
            {gt("Default")}
          </span>
        }
        label={gt("New threads start with this model")}
        align="center"
      />
    );
  }
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      data-slub-set-default="true"
      disabled={props.disabled}
      className={cn(
        "shrink-0 opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
      )}
      onClick={(event) => {
        event.stopPropagation();
        props.onSetDefault();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
      aria-label={gt("Set as default model for new threads")}
    >
      {gt("Set default")}
    </Button>
  );
}
