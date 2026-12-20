import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg } from "gt-react";
import { GaugeIcon } from "lucide-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

export function modelFallbackBannerItem(
  {
    fallbackModelName,
    defaultProviderName,
    defaultModelName,
    resetsAt,
    timestampFormat,
    onUseDefault,
    onDismiss,
  }: {
    readonly fallbackModelName: string;
    readonly defaultProviderName: string;
    readonly defaultModelName: string;
    readonly resetsAt: string | null;
    readonly timestampFormat: TimestampFormat;
    readonly onUseDefault: () => void;
    readonly onDismiss: () => void;
  },
  resolve: MessageResolver = m,
): ComposerBannerStackItem {
  return {
    id: "fallback-model",
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg("Using {model}", { model: fallbackModelName })),
    description: resetsAt
      ? resolve(
          msg("{provider} is out of usage · resets {time}", {
            provider: defaultProviderName,
            time: formatUpcomingTimestamp(
              resetsAt,
              timestampFormat,
              Date.now(),
              undefined,
              resolve,
            ),
          }),
        )
      : resolve(msg("{provider} is out of usage", { provider: defaultProviderName })),
    actions: (
      <Button size="xs" variant="ghost" onClick={onUseDefault}>
        {resolve(msg("Use {model}", { model: defaultModelName }))}
      </Button>
    ),
    dismissLabel: resolve(msg("Dismiss fallback model notice")),
    onDismiss,
  };
}

export function quotaWaitBannerItem(
  provider: string,
  reset: string | null,
  timestampFormat: TimestampFormat,
  resolve: MessageResolver,
): ComposerBannerStackItem {
  return {
    id: "usage-wait",
    variant: "info",
    icon: <GaugeIcon />,
    title: resolve(msg("Waiting for {provider}", { provider })),
    description: reset
      ? resolve(
          msg("Your queued message will send when quota returns. Expected reset {time}.", {
            time: formatUpcomingTimestamp(reset, timestampFormat, Date.now(), undefined, resolve),
          }),
        )
      : resolve(msg("Your queued message will send when quota returns.")),
  };
}
