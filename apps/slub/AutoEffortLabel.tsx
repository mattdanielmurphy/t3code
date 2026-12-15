import { useGT } from "gt-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../web/src/components/ui/tooltip";

/** What Auto picked for a sent prompt, shown small under the message; hover shows why. */
export function AutoEffortLabel(props: { level: string; reason?: string | undefined }) {
  const gt = useGT();
  const label = gt("Auto thinking · {level}", { level: props.level });
  return (
    <div className="flex justify-end px-1 pb-1 text-[11px] text-muted-foreground">
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} />}>{label}</TooltipTrigger>
        <TooltipPopup side="top">
          {gt(
            "Auto adjusts thinking time for each message. You can choose a level in the model menu.",
          )}
          {props.reason ? " " + props.reason : null}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}
