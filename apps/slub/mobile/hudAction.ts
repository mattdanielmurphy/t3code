/* Copied from hud-kit/web/action/hudAction.ts by hud-kit bin/sync-into. Edit it there, then run it again. */
/** Spread onto the host's button or Pressable. Native controls own focus,
 * keyboard activation, touch feedback and the skin. Text children supply
 * the accessible name unless the host provides an explicit label. */
export interface HudAction {
  onActivate: () => void;
  label?: string;
  busy?: boolean;
  disabled?: boolean;
  /** Persistent state of a toggle. Omit for a momentary action. */
  pressed?: boolean;
}

function actionState(action: HudAction) {
  const busy = action.busy === true;
  const disabled = busy || action.disabled === true;
  return { busy, disabled, activate: disabled ? undefined : action.onActivate };
}

export function reactAction(action: HudAction) {
  const { busy, disabled, activate } = actionState(action);
  return {
    type: "button" as const,
    disabled,
    "aria-label": action.label,
    "aria-busy": busy || undefined,
    "aria-pressed": action.pressed,
    onClick: activate,
  };
}

export function expoAction(action: HudAction) {
  const { busy, disabled, activate } = actionState(action);
  return {
    accessibilityRole: "button" as const,
    accessibilityLabel: action.label,
    accessibilityState: { busy, disabled, selected: action.pressed },
    disabled,
    onPress: activate,
  };
}
