import { useEffect, useRef } from "react";

export function useMouseGestures(actions: {
  onChoose: () => void;
  onComment: () => void;
  onHold: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  const origin = useRef({ x: 0, y: 0 });
  const cancel = () => clearTimeout(timer.current);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the pending gesture timer when its target unmounts
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    onPointerDown: (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      cancel();
      held.current = false;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        held.current = true;
        actions.onHold();
      }, 500);
    },
    onPointerMove: (event: React.PointerEvent) => {
      if (Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) > 8)
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onClick: () => {
      cancel();
      if (!held.current) actions.onChoose();
      held.current = false;
    },
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault();
      cancel();
      actions.onComment();
    },
  };
}
