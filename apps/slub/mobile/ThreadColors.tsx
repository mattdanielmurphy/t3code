import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";
import { Image } from "expo-image";
import { type ReactNode, useMemo } from "react";
import { ScopedVariables } from "uniwind";
import {
  AppearancePreferencesContext,
  useAppearancePreferences,
} from "../features/settings/appearance/AppearancePreferencesProvider";
import {
  createMobileThemeVariables,
  DEFAULT_MOBILE_THEME_ID,
  getMobileThemeColors,
} from "../lib/mobileTheme";
import { projectAutoMonogram } from "../lib/projectIcon";
import { projectFaviconUrlAtom } from "../state/assets";
import { useEnvironmentServerConfig, useProject } from "../state/entities";
import { projectDisplayName } from "./projectDisplayName";
import { closestSwatch, needsIconSample, threadColors, useProjectColor } from "./projectThread";

const empty = Atom.make<string | null>(null);

// A one-component BlurHash encodes just the image's average sRGB color after the header.
async function imageColor(src: string) {
  const hash = await Image.generateBlurhashAsync(src, [1, 1]);
  if (!hash || hash.length !== 6) return null;
  const digits =
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
  let rgb = 0;
  for (const digit of hash.slice(2)) rgb = rgb * 83 + digits.indexOf(digit);
  return closestSwatch(rgb >> 16, (rgb >> 8) & 255, rgb & 255);
}

export function ThreadColors({
  thread,
  children,
}: {
  thread: EnvironmentThreadShell;
  children: ReactNode;
}) {
  const prefs = useAppearancePreferences();
  const { themeId, themeAppearance } = prefs;
  const active = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const config = useEnvironmentServerConfig(thread.environmentId);
  const project =
    themeId === DEFAULT_MOBILE_THEME_ID &&
    active &&
    !isScratchProject(active, config?.scratchWorkspaceRoot)
      ? active
      : null;
  const src = useAtomValue(
    project && needsIconSample(project)
      ? projectFaviconUrlAtom({
          environmentId: project.environmentId,
          cwd: project.workspaceRoot,
          faviconPath: project.faviconPath,
        })
      : empty,
  );
  const monogram = project && projectAutoMonogram(projectDisplayName(project.title));
  const color = useProjectColor(
    project,
    monogram?.kind === "monogram" ? monogram.color : null,
    src,
    imageColor,
  );
  const variables = useMemo(() => {
    if (!color) return prefs.themeVariables;
    const c = threadColors(color, themeAppearance);
    const colors = {
      ...getMobileThemeColors(DEFAULT_MOBILE_THEME_ID, themeAppearance),
      ...c,
      surface: c.surfaceRaised,
    };
    return createMobileThemeVariables(colors, themeAppearance, c.surfaceRaised, [
      c.messageAction,
      c.messageActionForeground,
    ]);
  }, [color, themeAppearance, prefs.themeVariables]);
  const value = useMemo(() => ({ ...prefs, themeVariables: variables }), [prefs, variables]);
  return (
    <AppearancePreferencesContext.Provider value={value}>
      <ScopedVariables variables={variables}>{children}</ScopedVariables>
    </AppearancePreferencesContext.Provider>
  );
}
