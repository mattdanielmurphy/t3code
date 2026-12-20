import { useGT } from "gt-react";
import { SettingsRow } from "~/components/settings/settingsLayout";
import { Switch } from "~/components/ui/switch";
import { supportsSlubFullControls, useSlubFullControlsPreference } from "~/slubFullControls";
import { isAlphaWindow } from "./useWebUpdate";

export function SlubFullControlsSetting() {
  const gt = useGT();
  const [showFullControls, setShowFullControls] = useSlubFullControlsPreference();
  if (!supportsSlubFullControls() || isAlphaWindow()) return null;

  const title = gt("Show full controls");
  return (
    <SettingsRow
      title={title}
      devicePreference
      description={gt(
        "Show pull request and issue shortcuts and the ChatGPT Voice toolbar button.",
      )}
      control={
        <Switch
          aria-label={title}
          checked={showFullControls}
          onCheckedChange={setShowFullControls}
        />
      }
    />
  );
}
