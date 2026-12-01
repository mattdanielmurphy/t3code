import { useGT } from "gt-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";

/** What Auto picked for a sent prompt, shown small under the message; hover shows why. */
export function AutoEffortLabel(props: { level: string; reason?: string | undefined }) {
  const gt = useGT();
  const label = gt("auto · {level}", { level: props.level });
  return (
    <div className="flex justify-end px-1 pb-1 text-[11px] text-muted-foreground">
      {props.reason ? (
        <Tooltip>
          <TooltipTrigger render={<span />}>{label}</TooltipTrigger>
          <TooltipPopup side="top">
            {gt("Auto: {level} · {reason}", { level: props.level, reason: props.reason })}
          </TooltipPopup>
        </Tooltip>
      ) : (
        label
      )}
    </div>
  );
}
