import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ComposerBanner } from "./ComposerBanner";

const SLOT_ATTRIBUTE = "data-inline-reply-slot";

/** Where the timeline lets the composer place something at the end of the thread. */
export function InlineReplySlotTarget({ slotKey }: { slotKey: string }) {
  return <div {...{ [SLOT_ATTRIBUTE]: slotKey }} />;
}

function findSlot(slotKey: string) {
  return document.querySelector<HTMLElement>(`[${SLOT_ATTRIBUTE}="${CSS.escape(slotKey)}"]`);
}

/**
 * Draws its children at the end of the thread when the thread's slot is on the page, and in the
 * composer otherwise. Its state stays with the composer either way; only where it shows moves.
 */
export function InlineReplySlot({ slotKey, children }: { slotKey: string; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the timeline's slot element as the list mounts and recycles it
  useEffect(() => {
    let frame = 0;
    const sync = () => {
      frame = 0;
      const found = findSlot(slotKey);
      setSlot((current) => (current === found ? current : found));
    };
    sync();
    const observer = new MutationObserver(() => {
      if (frame === 0) frame = window.requestAnimationFrame(sync);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [slotKey]);
  if (slot && slot.isConnected) {
    return createPortal(
      <ComposerBanner.Root
        detached
        data-inline-pending-input="true"
        variant="info"
        className="my-3"
      >
        {children}
      </ComposerBanner.Root>,
      slot,
    );
  }
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
        {children}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
