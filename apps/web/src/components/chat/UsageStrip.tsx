import type {
  EnvironmentId,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
  UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits, paceOf, remainingPercent } from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { providerClients } from "../settings/providerDriverMeta";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { LimitWindows, ResetCredits } from "../usage/UsageLimits";
import { compactUsage } from "./usageStrip.logic";

type Account = UsageLimitsReport["accounts"][number];

function accountLabel(account: Account): string {
  if (!account.instanceId) return account.label;
  const driver = providerClients.get(account.driver)?.label ?? String(account.driver);
  const instance =
    account.displayName?.trim() ||
    (String(account.instanceId) !== String(account.driver) ? account.instanceId : "");
  return instance && instance.toLowerCase() !== driver.toLowerCase()
    ? `${driver} · ${instance}`
    : driver;
}

function AccountSummary({ account }: { readonly account: Account }) {
  const gt = useGT();
  const label = accountLabel(account);
  return (
    <>
      {label.includes("@") ? (
        <RedactedSensitiveText
          key={label}
          value={label}
          ariaLabel={gt("Toggle account label visibility")}
          revealTooltip={gt("Click to reveal account")}
          hideTooltip={gt("Click to hide account")}
          className="max-w-full truncate align-bottom font-sans text-xs leading-normal"
        />
      ) : (
        label
      )}
      {account.plan ? ` · ${account.plan}` : null}
    </>
  );
}

function UsageLimitsDetails({
  report,
  environmentId,
  now,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly now: number;
}) {
  const messages = useMessages();
  const [single] = report.accounts.length === 1 ? report.accounts : [];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="font-medium text-foreground">
          <T>Usage limits</T>
        </span>
        {single ? (
          <span className="min-w-0 truncate text-muted-foreground">
            <AccountSummary account={single} />
          </span>
        ) : null}
      </div>
      {report.accounts.map((account) => {
        const resetCreditInput =
          account.resetCreditInput ??
          (account.instanceId ? { instanceId: account.instanceId } : undefined);
        const notice = limitsNotice(account.limits, messages);
        const externalUsage = account.limits.externalUsage;
        return (
          <div key={account.id} className="flex min-w-0 flex-col gap-1">
            {report.accounts.length > 1 ? (
              <span className="truncate text-xs text-muted-foreground">
                <AccountSummary account={account} />
              </span>
            ) : null}
            {notice ? (
              <span className="text-xs text-muted-foreground">{notice}</span>
            ) : (
              <LimitWindows
                compact
                driver={account.driver}
                accentColor={account.accentColor}
                windows={account.limits.windows}
                now={now}
              />
            )}
            {externalUsage ? (
              <Button
                size="sm"
                variant="link"
                className="self-start"
                onClick={() => void ensureLocalApi().shell.openExternal(externalUsage.url)}
              >
                <T>Manage usage</T>
              </Button>
            ) : null}
            {resetCreditInput && account.limits.resetCredits ? (
              <ResetCredits
                environmentId={environmentId}
                input={resetCreditInput}
                credits={account.limits.resetCredits}
                now={now}
              />
            ) : null}
          </div>
        );
      })}
      {report.notices.map((notice) => (
        <span key={notice} className="text-xs text-muted-foreground">
          {notice}
        </span>
      ))}
    </div>
  );
}

function CompactWindow({
  window,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const gt = useGT();
  return (
    <span
      className={cn("tabular-nums", paceOf(window, now) === "ahead" && "text-warning-foreground")}
    >
      {gt("{label} {remaining}% left", {
        label: window.label,
        remaining: remainingPercent(window),
      })}
    </span>
  );
}

/**
 * Quota readout in the bottom-right corner of the chat: the weekly window at rest, session too
 * when it nears pace; hover, focus or tap opens every window. `/usage-limits` pins it open.
 */
export function UsageStrip({
  environmentId,
  providerInstanceId,
  model,
  providers,
  sources,
  pinned,
  onUnpin,
}: {
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly pinned: boolean;
  readonly onUnpin: () => void;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const [hoverOpen, setHoverOpen] = useState(false);
  const now = Date.parse(`${nowMinute}Z`);
  const report = collectProviderUsageLimits(providerInstanceId, providers, sources, now, model);
  if (report === null) return null;
  const { primary, session } = compactUsage(report, now);
  if (primary === null) return null;
  const open = pinned || hoverOpen;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setHoverOpen(next);
        if (!next) onUnpin();
      }}
    >
      <PopoverTrigger
        openOnHover
        delay={120}
        render={
          <button
            type="button"
            aria-label={gt("Usage limits")}
            data-usage-strip=""
            className="pointer-events-auto flex h-5 cursor-default items-center gap-1.5 rounded-sm px-1.5 text-2xs leading-none text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:text-foreground [-webkit-app-region:no-drag]"
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) setHoverOpen(true);
            }}
          />
        }
      >
        <GaugeIcon aria-hidden className="size-3" />
        <CompactWindow window={primary} now={now} />
        {session ? (
          <>
            <span aria-hidden>·</span>
            <CompactWindow window={session} now={now} />
          </>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" sideOffset={6} width="lg" padding="compact">
        <UsageLimitsDetails report={report} environmentId={environmentId} now={now} />
      </PopoverPopup>
    </Popover>
  );
}
