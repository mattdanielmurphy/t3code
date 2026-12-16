import { useSyncExternalStore } from "react";
import { msg, useGT } from "gt-react";

import { m, type MessageResolver } from "../web/src/i18n/messages";
import type { ComposerBannerStackItem } from "../web/src/components/chat/ComposerBannerStack";
import { Button } from "../web/src/components/ui/button";
import { Spinner } from "../web/src/components/ui/spinner";
import {
  readTypingHold,
  releaseTypingHold,
  subscribeTypingHolds,
  type TypingHoldSnapshot,
} from "./typingHold";

export const TYPING_HOLD_BANNER_ID = "slub-typing-hold";

export function useTypingHold(threadKey: string): TypingHoldSnapshot | null {
  return useSyncExternalStore(subscribeTypingHolds, () => readTypingHold(threadKey));
}

function TypingHoldTitle({ hold }: { readonly hold: TypingHoldSnapshot }) {
  const gt = useGT();
  return (
    <span aria-live="polite">
      {hold.messageCount > 1
        ? gt("Waiting while you type · {count} messages will go as one", {
            count: hold.messageCount,
          })
        : gt("Waiting while you type")}
    </span>
  );
}

/** The composer banner shown while a sent message waits for the user to stop typing. */
export function typingHoldBannerItems(
  threadKey: string,
  hold: TypingHoldSnapshot | null,
  resolve: MessageResolver = m,
): ComposerBannerStackItem[] {
  if (hold === null) return [];
  return [
    {
      id: TYPING_HOLD_BANNER_ID,
      variant: "info",
      icon: <Spinner size="xs" aria-hidden="true" />,
      title: <TypingHoldTitle hold={hold} />,
      description: hold.typing
        ? resolve(msg("Anything you send now joins it. It goes once you stop typing."))
        : resolve(msg("It goes in a moment unless you start typing again.")),
      actions: (
        <Button
          size="xs"
          variant="ghost"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => releaseTypingHold(threadKey)}
        >
          {resolve(msg("Send now"))}
        </Button>
      ),
    },
  ];
}
