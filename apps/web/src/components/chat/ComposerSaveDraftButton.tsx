import { useGT } from "gt-react";
import { SaveIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Keeps the current prompt as a draft, the same as the save-draft shortcut. */
export function ComposerSaveDraftButton(props: {
  shortcutLabel: string | null;
  onSaveDraft: () => void;
}) {
  const gt = useGT();
  const label = gt("Save as draft");
  return (
    <SharedTooltipTrigger
      label={props.shortcutLabel ? `${label} (${props.shortcutLabel})` : label}
      render={
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={label}
          onPointerDown={(event) => event.preventDefault()}
          onClick={props.onSaveDraft}
          className="shrink-0"
        >
          <SaveIcon />
        </Button>
      }
    />
  );
}
