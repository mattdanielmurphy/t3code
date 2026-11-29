import { DEFAULT_UNIFIED_SETTINGS, type ServerSettings } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  cloneElement,
  type ElementType,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../web/src/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { usePrimarySettings, useUpdatePrimarySettings } from "../web/src/hooks/useSettings";
import { APP_VERSION } from "../web/src/branding";
import { promoteSlubDefault, useSlubDefaults } from "./defaultsStore";
import { createVoteClient } from "./defaultVotes";
import { formatDefaultValue, isSecretSettingKey, jsonEqual } from "./settingDefaults";
import rowKeys from "./settingRowKeys.json" with { type: "json" };

const ROW_KEYS: Readonly<Record<string, ReadonlyArray<string>>> = rowKeys;
const NO_KEYS: ReadonlyArray<string> = [];
const NO_VALUES: Readonly<Record<string, unknown>> = {};
const compiledDefaults = DEFAULT_UNIFIED_SETTINGS as unknown as Readonly<Record<string, unknown>>;

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

const voteClient = createVoteClient({
  storage: browserStorage(),
  fetch: (...args) => globalThis.fetch(...args),
  appVersion: APP_VERSION,
});
// A vote queued in an earlier session goes out as soon as this one starts.
void voteClient.flush();
globalThis.addEventListener?.("online", () => void voteClient.flush());

type Promotion = "idle" | "working" | "done" | "unpushed" | "failed";

interface RowDefaultInput {
  readonly rowId: string | undefined;
  readonly settingKeys: ReadonlyArray<string>;
  /** Server settings of every environment the row edits, when the page is scoped to some. */
  readonly environmentSettings: ReadonlyArray<ServerSettings>;
  readonly hasReset: boolean;
  /** A project's own value is an override, not a candidate default. */
  readonly projectScope: boolean;
}

export interface RowDefault {
  readonly changed: boolean;
  /** Replaces the reset arrow's tooltip with "Default: …". */
  readonly withDefaultTooltip: (resetAction: ReactNode, resetButton: ElementType) => ReactNode;
  /** The owner has just promoted this value, so the upstream reset arrow no longer applies. */
  readonly suppressReset: boolean;
  readonly dot: ReactNode;
  readonly actions: ReactNode;
  /** A reset arrow for rows whose upstream control has none, so a changed value has a way back. */
  readonly fallbackReset: (resetButton: ElementType) => ReactNode;
}

/**
 * What a settings row shows about its default: a dot when the value differs, "Default: …" on the
 * reset arrow, and either the owner's "Make this the default" or everyone else's vote button.
 * Rows whose setting keys are unknown get the dot and nothing else.
 */
export function useSlubRowDefault(input: RowDefaultInput): RowDefault {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const { owner, live } = useSlubDefaults(environmentId);
  const updateSettings = useUpdatePrimarySettings();
  const keys = input.projectScope
    ? NO_KEYS
    : [...new Set([...input.settingKeys, ...(ROW_KEYS[input.rowId ?? ""] ?? NO_KEYS)])].filter(
        (key) => !isSecretSettingKey(key),
      );
  const current = usePrimarySettings((settings) =>
    keys.length === 0
      ? NO_VALUES
      : Object.fromEntries(
          keys.map((key) => [key, (settings as unknown as Record<string, unknown>)[key]]),
        ),
  );
  const [promotion, setPromotion] = useState<Promotion>("idle");
  const votedKeys = useSyncExternalStore(
    voteClient.subscribe,
    voteClient.snapshot,
    voteClient.snapshot,
  );

  const defaultFor = (key: string) =>
    Object.hasOwn(live, key) ? live[key] : compiledDefaults[key];
  const currentFor = (key: string) => {
    const fromEnvironments = input.environmentSettings
      .map((settings) => (settings as unknown as Record<string, unknown>)[key])
      .find((value) => !jsonEqual(value, defaultFor(key)));
    return fromEnvironments ?? current[key];
  };
  const changedKeys = keys.filter((key) => !jsonEqual(currentFor(key), defaultFor(key)));
  const keysKnown = keys.length > 0;
  const changed = keysKnown ? changedKeys.length > 0 : input.hasReset && !input.projectScope;
  const suppressReset =
    owner &&
    keysKnown &&
    changedKeys.length === 0 &&
    input.hasReset &&
    keys.some((key) => Object.hasOwn(live, key));

  const firstChanged = changedKeys[0];
  const defaultLabel =
    firstChanged === undefined
      ? undefined
      : gt("Default: {value}", {
          value: formatDefaultValue(firstChanged, defaultFor(firstChanged)),
        });

  const withDefaultTooltip = (resetAction: ReactNode, resetButton: ElementType): ReactNode => {
    if (defaultLabel === undefined || !isValidElement(resetAction)) return resetAction;
    const element = resetAction as ReactElement<{ tooltip?: string }>;
    // Only the plain reset arrow, and only when it sets no tooltip of its own.
    return element.type === resetButton && element.props.tooltip === undefined
      ? cloneElement(element, { tooltip: defaultLabel })
      : resetAction;
  };

  const dot = changed ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={gt("Changed from the default")}
            className="inline-flex size-5 shrink-0 items-center justify-center"
          />
        }
      >
        <span className="size-1.5 rounded-full bg-muted-foreground/60" />
      </TooltipTrigger>
      <TooltipPopup side="top">{defaultLabel ?? gt("Changed from the default")}</TooltipPopup>
    </Tooltip>
  ) : null;

  const promote = async () => {
    if (environmentId === null) return;
    setPromotion("working");
    let unpushed = false;
    for (const key of changedKeys) {
      const outcome = await promoteSlubDefault(environmentId, key, currentFor(key));
      if (!outcome.ok) {
        setPromotion("failed");
        return;
      }
      if (!outcome.committed || !outcome.pushed) unpushed = true;
    }
    setPromotion(unpushed ? "unpushed" : "done");
  };

  const voted = changedKeys.length > 0 && changedKeys.every((key) => votedKeys.has(key));
  const actions =
    !changed || !keysKnown || changedKeys.length === 0 ? null : owner ? (
      <div className="flex items-center gap-2 pt-0.5 text-xs text-muted-foreground">
        {promotion === "done" ? (
          <span>{gt("Saved as the default")}</span>
        ) : promotion === "unpushed" ? (
          <span>{gt("Saved as the default here. It has not been pushed yet.")}</span>
        ) : promotion === "failed" ? (
          <span>{gt("Could not save the default")}</span>
        ) : (
          <Button
            size="micro"
            variant="ghost-muted"
            disabled={promotion === "working"}
            onClick={() => void promote()}
          >
            {gt("Make this the default")}
          </Button>
        )}
      </div>
    ) : (
      <div className="flex items-center gap-1 pt-0.5 text-xs text-muted-foreground">
        {voted ? (
          <>
            <span>{gt("Thanks, noted")}</span>
            <span aria-hidden>·</span>
            <Button
              size="micro"
              variant="ghost-muted"
              onClick={() => {
                for (const key of changedKeys) void voteClient.withdrawVote(key);
              }}
            >
              {gt("Undo")}
            </Button>
          </>
        ) : (
          <Button
            size="micro"
            variant="ghost-muted"
            onClick={() => {
              for (const key of changedKeys) void voteClient.castVote(key, currentFor(key));
            }}
          >
            {gt("I think this should be the default")}
          </Button>
        )}
      </div>
    );

  const fallbackReset = (resetButton: ElementType): ReactNode => {
    if (input.hasReset || changedKeys.length === 0) return null;
    const ResetButton = resetButton;
    return (
      <ResetButton
        ariaLabel={gt("Reset to default")}
        tooltip={defaultLabel}
        onClick={() =>
          void updateSettings(
            Object.fromEntries(changedKeys.map((key) => [key, defaultFor(key)])) as Parameters<
              typeof updateSettings
            >[0],
          )
        }
      />
    );
  };

  return { changed, withDefaultTooltip, suppressReset, dot, actions, fallbackReset };
}
