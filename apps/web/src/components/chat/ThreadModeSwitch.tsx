import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { CodeIcon, PaletteIcon } from "lucide-react";
import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import type { ThreadMode } from "../../threadModeStore";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Code / Design for one thread. Switching only changes the view: no run, same draft. */
export function ThreadModeSwitch(props: {
  mode: ThreadMode;
  onModeChange: (mode: ThreadMode) => void;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "chat.toggleDesign");
  const label = (name: string) => (shortcut ? `${name} (${shortcut})` : name);
  return (
    <ToggleGroup
      aria-label={gt("Thread view")}
      data-thread-mode-switch="true"
      className="shrink-0"
      value={[props.mode]}
      onValueChange={(next) => {
        const value = next[0];
        if (value === "code" || value === "design") props.onModeChange(value);
      }}
    >
      <SharedTooltipTrigger
        render={<Toggle value="code" />}
        label={label(gt("Code"))}
        side="bottom"
      >
        <CodeIcon aria-hidden className="size-3.5" />
        <T>Code</T>
      </SharedTooltipTrigger>
      <SharedTooltipTrigger
        render={<Toggle value="design" />}
        label={label(gt("Design"))}
        side="bottom"
      >
        <PaletteIcon aria-hidden className="size-3.5" />
        <T>Design</T>
      </SharedTooltipTrigger>
    </ToggleGroup>
  );
}
