import { useCallback, useSyncExternalStore, type CSSProperties } from "react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";
import { projectFaviconUrlAtom } from "../web/src/state/assets";
import { appAtomRegistry, subscribeAtomChanges } from "../web/src/rpc/atomRegistry";
import { deriveProjectIdentity } from "../web/src/projectIdentity";
import type { ThemeAppearance } from "@t3tools/shared/themePalettes";
import { closestSwatch, needsIconSample, threadColors, useProjectColor } from "./projectThread";

const empty = Atom.make<string | null>(null);
export function threadIconAtom(project: EnvironmentProject | null) {
  return project && needsIconSample(project)
    ? projectFaviconUrlAtom({
        environmentId: project.environmentId,
        cwd: project.workspaceRoot,
        faviconPath: project.faviconPath,
      })
    : empty;
}

export function useThreadIconUrl(project: EnvironmentProject | null) {
  const atom = threadIconAtom(project);
  return useSyncExternalStore(
    useCallback((change) => subscribeAtomChanges(atom, change), [atom]),
    useCallback(() => appAtomRegistry.get(atom), [atom]),
  );
}

async function imageColor(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, 16, 16);
  const pixels = ctx.getImageData(0, 0, 16, 16).data;
  // Average linear light, as in the mobile BlurHash DC component.
  const sum = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      sum[channel]! += (pixels[i + channel]! / 255) ** 2.2 * (pixels[i + 3]! / 255);
    }
  }
  const average = (i: number) => 255 * (sum[i]! / 256) ** (1 / 2.2);
  return closestSwatch(average(0), average(1), average(2));
}

export function useProjectThreadColors(
  project: Pick<EnvironmentProject, "title" | "projectIcon" | "faviconPath"> | null,
  appearance: ThemeAppearance,
  url: string | null,
) {
  const color = useProjectColor(
    project,
    project ? deriveProjectIdentity(project.title).color : null,
    url,
    imageColor,
  );
  return color ? threadColors(color, appearance) : undefined;
}

export function useThreadStyle(
  project: Pick<EnvironmentProject, "title" | "projectIcon" | "faviconPath"> | null,
  appearance: ThemeAppearance,
  url: string | null,
): CSSProperties | undefined {
  const c = useProjectThreadColors(project, appearance, url);
  if (!c) return undefined;
  return {
    "--background": c.canvas,
    "--card": c.surfaceRaised,
    "--surface-raised": c.surfaceRaised,
    "--app-theme-surface-raised": c.surfaceRaised,
    "--app-theme-toolbar-border": c.border,
    "--app-theme-input": c.border,
    "--border": c.border,
    "--message-surface": c.messageSurface,
    "--message-foreground": c.messageForeground,
    "--primary": c.messageAction,
    "--primary-foreground": c.messageActionForeground,
    "--message-action": c.messageAction,
    "--message-action-hover": c.messageActionHover,
    "--message-action-foreground": c.messageActionForeground,
    "--ring": c.messageAction,
  } as CSSProperties;
}
