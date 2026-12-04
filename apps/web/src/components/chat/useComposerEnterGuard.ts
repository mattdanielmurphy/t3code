import {
  ENTER_GUARD_CHORD_WINDOW_MS,
  type EnterGuardHoldReason,
  createEnterChordTracker,
  decideEnterGuard,
} from "@t3tools/client-runtime/composer-enter-guard";
import { useEffect, useEffectEvent, useRef, useState } from "react";

const NOTICE_VISIBLE_MS = 2600;
const NOTICE_FADE_MS = 200;

export interface ComposerEnterGuardNotice {
  readonly id: number;
  readonly reason: EnterGuardHoldReason;
  readonly fading: boolean;
}

interface PendingSend {
  readonly text: string;
  readonly enterTimeStamp: number;
  readonly send: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * Holds a plain-Enter send that looks like a slip and shows why. A plain Enter that passes still
 * waits until Enter is released (at most the chord window) so a key pressed just after it can
 * still hold the send.
 */
export function useComposerEnterGuard() {
  const [notice, setNotice] = useState<ComposerEnterGuardNotice | null>(null);
  const trackerRef = useRef(createEnterChordTracker());
  const heldTextRef = useRef<string | null>(null);
  const pendingRef = useRef<PendingSend | null>(null);
  const noticeTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearNoticeTimers = () => {
    for (const timer of noticeTimersRef.current) clearTimeout(timer);
    noticeTimersRef.current = [];
  };

  const hideNotice = () => {
    clearNoticeTimers();
    setNotice(null);
  };

  const hold = (text: string, reason: EnterGuardHoldReason) => {
    heldTextRef.current = text;
    clearNoticeTimers();
    const id = Date.now();
    setNotice({ id, reason, fading: false });
    noticeTimersRef.current = [
      setTimeout(
        () => setNotice((current) => (current?.id === id ? { ...current, fading: true } : current)),
        NOTICE_VISIBLE_MS - NOTICE_FADE_MS,
      ),
      setTimeout(
        () => setNotice((current) => (current?.id === id ? null : current)),
        NOTICE_VISIBLE_MS,
      ),
    ];
  };

  const flushPending = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    heldTextRef.current = null;
    hideNotice();
    pending.send();
  };

  const onWindowKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const pending = pendingRef.current;
    if (
      pending &&
      event.key !== "Enter" &&
      trackerRef.current.isChordAfter(event, pending.enterTimeStamp)
    ) {
      clearTimeout(pending.timer);
      pendingRef.current = null;
      hold(pending.text, "chord");
    }
    trackerRef.current.keyDown(event);
  });
  const onWindowKeyUp = useEffectEvent((event: KeyboardEvent) => {
    trackerRef.current.keyUp(event);
    if (event.key === "Enter") flushPending();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window key listeners while mounted; they see keyups and keys held across focus changes, which the editor never receives.
  useEffect(() => {
    const tracker = trackerRef.current;
    const timers = noticeTimersRef;
    const onBlur = () => tracker.reset();
    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("keyup", onWindowKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("keyup", onWindowKeyUp, true);
      window.removeEventListener("blur", onBlur);
      const pending = pendingRef.current;
      if (pending) clearTimeout(pending.timer);
      pendingRef.current = null;
      for (const timer of timers.current) clearTimeout(timer);
    };
  }, []);

  /** Routes a plain-Enter send through the guard. `text` is the prompt as it will be sent. */
  const guardEnterSend = (event: KeyboardEvent, text: string, send: () => void) => {
    if (pendingRef.current) return;
    const decision = decideEnterGuard({
      text,
      heldText: heldTextRef.current,
      chord: trackerRef.current.heldAt(event.timeStamp),
    });
    if (decision.action === "hold") {
      hold(text, decision.reason);
      return;
    }
    if (decision.confirmed) {
      heldTextRef.current = null;
      hideNotice();
      send();
      return;
    }
    pendingRef.current = {
      text,
      enterTimeStamp: event.timeStamp,
      send,
      timer: setTimeout(flushPending, ENTER_GUARD_CHORD_WINDOW_MS),
    };
  };

  return { notice, guardEnterSend };
}
