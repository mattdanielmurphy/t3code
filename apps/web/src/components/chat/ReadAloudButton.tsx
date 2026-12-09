import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import { LoaderCircleIcon, SettingsIcon, SquareIcon, Volume2Icon } from "lucide-react";
import { useState } from "react";
import { playSpeechifyReader } from "../../browser/playSpeechifyReader";
import { isElectron } from "../../env";
import { usePreparedConnection, useEnvironmentScope } from "../../state/session";
import { AuthOrchestrationOperateScope, AuthPreviewOperateScope } from "@t3tools/contracts";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { shortcutLabelForCommand } from "../../keybindings";
import { startReadAloud, stopReadAloud, continueReadAloud, useReadAloud } from "../../readAloud";
import { ReadAloudControls } from "../settings/ReadAloudSettings";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";

export function ReadAloudButton({
  environmentId,
  threadRef,
  messageId,
  text,
}: {
  environmentId: EnvironmentId;
  threadRef: ScopedThreadRef | null;
  messageId: string;
  text: string;
}) {
  const gt = useGT();
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOpenReader = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const [openingReader, setOpeningReader] = useState(false);
  const player = useReadAloud();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "readAloud.continue");
  const active =
    player.messageId === messageId && player.phase !== "idle" && player.phase !== "error";
  return (
    <div className="group/read-aloud flex flex-wrap items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        disabled={!prepared || !allowed}
        aria-busy={active && player.phase === "loading"}
        onClick={() => {
          if (active) stopReadAloud();
          else if (prepared) startReadAloud(prepared, messageId, text);
        }}
      >
        {active ? <SquareIcon /> : <Volume2Icon />}
        {active
          ? player.phase === "loading"
            ? gt("Loading… Stop")
            : gt("Stop", { $context: "stop reading aloud" })
          : gt("Read aloud")}
      </Button>
      <span className="opacity-0 group-hover/read-aloud:opacity-100 group-focus-within/read-aloud:opacity-100 pointer-coarse:opacity-100">
        <Popover>
          <PopoverTrigger
            render={
              <Button variant="ghost" size="icon-sm" aria-label={gt("Read aloud settings")} />
            }
          >
            <SettingsIcon />
          </PopoverTrigger>
          <PopoverPopup side="top" align="start" width="sm">
            <div className="grid gap-3 p-3">
              {isElectron && canOpenReader && threadRef && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={openingReader}
                  onClick={async () => {
                    setOpeningReader(true);
                    const result = await playSpeechifyReader(threadRef, text).catch(
                      () => "unavailable",
                    );
                    setOpeningReader(false);
                    if (result === "unavailable") {
                      toastManager.add({
                        type: "error",
                        title: gt("Speechify Reader couldn’t start"),
                        description: gt(
                          "Open the Reader tab and sign in if prompted, then try again.",
                        ),
                      });
                    }
                  }}
                >
                  {openingReader ? <LoaderCircleIcon className="animate-spin" /> : <Volume2Icon />}
                  <T>Read in Speechify</T>
                </Button>
              )}
              <ReadAloudControls environmentId={environmentId} />
            </div>
          </PopoverPopup>
        </Popover>
      </span>
      {active && player.phase === "paused-after-first-paragraph" && (
        <span role="status" className="flex flex-wrap items-center gap-2 text-sm">
          <T>Keep reading?</T>
          <Button size="sm" variant="outline" onClick={continueReadAloud}>
            <T>Continue</T>
            {shortcut && <kbd>{shortcut}</kbd>}
          </Button>
          <Button size="sm" variant="ghost" onClick={stopReadAloud}>
            <T>Stop</T>
          </Button>
        </span>
      )}
      {player.messageId === messageId && player.phase === "error" && (
        <span role="alert" className="text-sm text-destructive">
          {player.error}
        </span>
      )}
    </div>
  );
}
