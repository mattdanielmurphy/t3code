import {
  CheckIcon,
  ExpandIcon,
  HandIcon,
  MessageSquareIcon,
  MouseIcon,
  MousePointer2Icon,
} from "lucide-react";

export function MouseGestureHints() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none flex gap-1 opacity-0 group-hover/gesture:opacity-100 group-focus-within/gesture:opacity-100"
    >
      {(
        [
          ["choose", MousePointer2Icon, CheckIcon],
          ["comment", MouseIcon, MessageSquareIcon],
          ["zoom", HandIcon, ExpandIcon],
        ] as const
      ).map(([key, Input, Action]) =>
        Input && Action ? (
          <span
            key={key}
            className="flex items-center gap-1 rounded bg-popover/95 p-1 text-popover-foreground shadow-sm ring-1 ring-border"
          >
            <Input className="size-3" />
            <Action className="size-3" />
          </span>
        ) : null,
      )}
    </span>
  );
}
