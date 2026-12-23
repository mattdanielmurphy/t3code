import { useAtomValue } from "@effect/atom-react";
import { useLocation, useParams, useRouter } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { CodeIcon, PaletteIcon } from "lucide-react";

import { shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useThreadMode, useThreadModeStore } from "../../threadModeStore";
import { resolveThreadRouteTarget } from "../../threadRoutes";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { DESIGNS_PATH, returnToCode } from "./mainAppLocation";

/** Code / Design for the whole app. Design is the home for every thread's designs. */
export function AppModeSwitch() {
  const gt = useGT();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const onDesigns = useLocation({ select: (location) => location.pathname === DESIGNS_PATH });
  const threadKey = useParams({
    strict: false,
    select: (params) => {
      const target = resolveThreadRouteTarget(params);
      return target?.kind === "server" ? scopedThreadKey(target.threadRef) : null;
    },
  });
  const threadMode = useThreadMode(threadKey);
  // The shortcut switches an open thread's own view, so it is only this button's away from threads.
  const shortcut =
    threadKey === null ? shortcutLabelForCommand(keybindings, "chat.toggleDesign") : null;
  const label = (name: string) => (shortcut ? `${name} (${shortcut})` : name);
  const leaveSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  const showCode = () => {
    leaveSidebar();
    if (onDesigns) returnToCode(router);
    else if (threadKey !== null) useThreadModeStore.getState().setMode(threadKey, "code");
  };
  const showDesigns = () => {
    leaveSidebar();
    if (!onDesigns) void router.navigate({ to: DESIGNS_PATH });
  };
  return (
    <div className="shrink-0 px-3 pt-1 pb-1">
      <ToggleGroup
        aria-label={gt("App view")}
        data-app-mode-switch="true"
        className="w-full"
        value={[onDesigns ? "design" : threadMode]}
      >
        <SharedTooltipTrigger
          render={<Toggle value="code" className="flex-1" onClick={showCode} />}
          label={label(gt("Code"))}
          side="bottom"
        >
          <CodeIcon aria-hidden className="size-3.5" />
          <T>Code</T>
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={<Toggle value="design" className="flex-1" onClick={showDesigns} />}
          label={onDesigns ? label(gt("Design")) : label(gt("All designs"))}
          side="bottom"
        >
          <PaletteIcon aria-hidden className="size-3.5" />
          <T>Design</T>
        </SharedTooltipTrigger>
      </ToggleGroup>
    </div>
  );
}
