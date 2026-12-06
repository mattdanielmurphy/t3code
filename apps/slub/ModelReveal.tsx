import { type ReactNode, useEffect, useRef } from "react";

import { cn } from "../web/src/lib/utils";
import "./hudkit/reveal/reveal.css";
import "./hudkit/reveal/reveal.js";

type RevealBinding = {
  navigate: () => boolean;
  state: () => { armed: boolean };
  destroy: () => void;
};
type HudReveal = {
  bind: (
    el: HTMLElement,
    options: {
      hover?: HTMLElement | undefined;
      input?: HTMLElement | null | undefined;
      inputMatch?: string;
      armed?: boolean;
    },
  ) => RevealBinding;
};

/** The composer's model and thinking-level box: hovering either part counts as hovering the icon. */
const MODEL_CHIP = '[data-slub-model-chip="true"]';

/** Where the user types: events inside it (a click, the first key) count as arriving. */
const COMPOSER_EDITOR = '[data-testid="composer-editor"]';

// The composer remounts its controls between footer layouts, which is not an arrival: the arm state and
// the thread last arrived on outlive each mount, so Cmd-Tab, then a click into the box, reveals once.
let carriedArmed = true;
let arrivedOn: string | null = null;

/**
 * The model icon that slides open to show the model's full name (hud-kit reveal), inside the picker's
 * trigger button: on arriving at the thread or regaining window focus, on the first click or key in the
 * text box (once per arrival), and on hover or keyboard focus of the trigger or of the whole model-and-level box around it. The name is also the
 * trigger's accessible label, so it is never only visual.
 */
export function SlubModelReveal(props: {
  /** Changes when the user arrives on another thread or draft. */
  arrivalKey: string;
  icon: ReactNode;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const { arrivalKey } = props;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reveal = (window as unknown as { HUDReveal: HudReveal }).HUDReveal;
    const binding = reveal.bind(el, {
      hover: el.closest<HTMLElement>(MODEL_CHIP) ?? el.closest("button") ?? el,
      input: el.closest("form"),
      inputMatch: COMPOSER_EDITOR,
      armed: carriedArmed,
    });
    if (arrivedOn !== arrivalKey) {
      arrivedOn = arrivalKey;
      binding.navigate();
    }
    return () => {
      carriedArmed = binding.state().armed;
      binding.destroy();
    };
  }, [arrivalKey]);
  return (
    <span ref={ref} className={cn("hk-reveal min-w-0", props.className)}>
      <span className="rv-icon">{props.icon}</span>
      <span className="rv-clip">
        <span
          // The layout code reads this label's hidden width, so the row leaves room for the name.
          data-chat-provider-model-picker-label="true"
          className="rv-label max-w-56 flex-1"
        >
          <span>{props.label}</span>
        </span>
      </span>
    </span>
  );
}
