import { useSyncExternalStore } from "react";
import { msg } from "gt-react";
import { TextQuoteIcon } from "lucide-react";

import { m, type MessageResolver } from "../web/src/i18n/messages";
import { ComposerBanner } from "../web/src/components/chat/ComposerBanner";
import type { ComposerBannerStackItem } from "../web/src/components/chat/ComposerBannerStack";
import { Button } from "../web/src/components/ui/button";
import {
  clearCarriedContext,
  readCarriedContext,
  subscribeCarriedContext,
  toggleCarriedContext,
  type CarriedContext,
} from "./carriedContext";

export const CARRIED_CONTEXT_BANNER_ID = "slub-carried-context";

export function useCarriedContext(draftKey: string): CarriedContext | null {
  return useSyncExternalStore(subscribeCarriedContext, () => readCarriedContext(draftKey));
}

/** The rest of the original message, folded away above the composer until the draft is sent. */
export function carriedContextBannerItems(
  draftKey: string,
  carried: CarriedContext | null,
  resolve: MessageResolver = m,
): ComposerBannerStackItem[] {
  if (carried === null) return [];
  return [
    {
      id: CARRIED_CONTEXT_BANNER_ID,
      variant: "default",
      icon: <TextQuoteIcon />,
      title: resolve(msg("Context from your original message")),
      // One line when folded; the banner cuts it off and "Show" opens the rest.
      ...(carried.expanded ? {} : { description: carried.text.replace(/\s+/g, " ") }),
      actions: (
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={carried.expanded}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => toggleCarriedContext(draftKey)}
        >
          {carried.expanded ? resolve(msg("Hide")) : resolve(msg("Show"))}
        </Button>
      ),
      ...(carried.expanded
        ? {
            children: (
              <ComposerBanner.Scroll className="max-h-[min(12rem,30dvh)]">
                <p
                  data-carried-context-text=""
                  className="whitespace-pre-wrap wrap-anywhere pe-2 pb-1 ps-[calc(var(--composer-banner-icon-column)+var(--spacing))] text-muted-foreground"
                >
                  {carried.text}
                </p>
              </ComposerBanner.Scroll>
            ),
          }
        : {}),
      dismissLabel: resolve(msg("Remove context")),
      onDismiss: () => clearCarriedContext(draftKey),
    },
  ];
}
