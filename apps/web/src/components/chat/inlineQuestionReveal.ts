import { useEffect, useState } from "react";
import { publishInlineFieldExtras } from "./inlineReplyStore";

/** Asks the timeline to bring an inline question into view and focus it. */
export const REVEAL_INLINE_QUESTION_EVENT = "t3:reveal-inline-question";

export function revealInlineQuestion(questionId: string) {
  const field = document.querySelector<HTMLElement>(
    `[data-inline-questions] fieldset[data-question-id="${CSS.escape(questionId)}"]`,
  );
  if (field) {
    focusQuestionField(field);
    return;
  }
  window.dispatchEvent(new CustomEvent(REVEAL_INLINE_QUESTION_EVENT, { detail: { questionId } }));
}

export function focusQuestionField(field: HTMLElement) {
  field.scrollIntoView({ block: "center", behavior: "smooth" });
  field
    .querySelector<HTMLElement>('button[data-question-option], [contenteditable="true"], input')
    ?.focus({ preventScroll: true });
}

/**
 * Whether any inline question is on screen above the composer. The composer points to the
 * questions only while they are scrolled away.
 */
export function useInlineQuestionsInView(enabled: boolean): boolean {
  const [inView, setInView] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks on-screen layout the timeline owns
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const bottom =
        document.querySelector("[data-chat-composer-form]")?.getBoundingClientRect().top ??
        window.innerHeight;
      const visible = [...document.querySelectorAll("[data-inline-questions]")].some((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > 0 && rect.top < bottom;
      });
      setInView(visible);
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(check);
    };
    schedule();
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
    };
  }, [enabled]);
  return enabled && inView;
}

/** Lends the composer's answer-field extras to the fields drawn in the thread. */
export function usePublishInlineFieldExtras(
  key: string | undefined,
  extras: Readonly<Record<string, unknown>>,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the composer's latest callbacks to fields rendered elsewhere
  useEffect(() => {
    if (key === undefined) return;
    publishInlineFieldExtras(key, extras);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- withdraws them when the composer leaves the thread
  useEffect(() => {
    if (key === undefined) return;
    return () => publishInlineFieldExtras(key, null);
  }, [key]);
}
