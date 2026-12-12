import { useAtomValue } from "@effect/atom-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useMemo } from "react";
import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorContrastRatio,
  themeColorWithAlpha,
  type MobileThemeVariables,
} from "../lib/mobileTheme";
import { environmentProjects } from "../state/projects";
import { projectTagTokens } from "./projectTags";

const noProjects = Atom.make(new Map<string, string>());

// Chips carry no favicon: the iPhone icon path could not be checked in the app, so it stays out.
export function useProjectFieldTokens(value: string, environmentId: EnvironmentId | undefined) {
  const tags = useMemo(() => projectTagTokens(value), [value]);
  const key = JSON.stringify([
    ...new Set(tags.filter(({ tag }) => !tag.continuation).map(({ tag }) => tag.projectId)),
  ]);
  const titles = useAtomValue(
    useMemo(() => {
      if (!environmentId || key === "[]") return noProjects;
      const ids = (JSON.parse(key) as string[]).filter(Schema.is(ProjectId));
      return Atom.make((get) => {
        const projects = new Map<string, string>();
        for (const projectId of ids) {
          const project = get(environmentProjects.projectAtom({ environmentId, projectId }));
          if (project) projects.set(projectId, project.title);
        }
        return projects;
      });
    }, [environmentId, key]),
  );
  return useMemo(
    () =>
      tags.map(({ start, end, source, tag }) => ({
        type: "project",
        label: tag.continuation ? "" : `#${titles.get(tag.projectId) ?? tag.name}`,
        iconUri: null,
        projectBlockId: tag.blockId,
        projectId: tag.projectId,
        projectContinuation: tag.continuation === true,
        start,
        end,
        source,
      })),
    [tags, titles],
  );
}

// Below this the field's fill reads as the composer itself (some light themes' subtle colour sits
// 1% off the composer glass), so the fill falls back to a light wash of the text colour.
const minimumFieldContrast = 1.08;
// The composer glass draws lighter than its flattened colour (dark: #181919 renders near #282828).
// A light wash lands darker and clears it; a dark theme's wash lightens toward the glass, so it needs
// twice the strength to read as its own field.
const fieldWash = { light: 0.06, dark: 0.12 };

export function createProjectFieldTheme(theme: MobileThemeVariables) {
  const composer = flattenThemeColor(theme["--color-composer-surface"], theme["--color-screen"]);
  const subtle = flattenThemeColor(theme["--color-subtle"], composer);
  const wash = isDarkThemeColor(composer) ? fieldWash.dark : fieldWash.light;
  const projectSurface =
    themeColorContrastRatio(subtle, composer) >= minimumFieldContrast
      ? subtle
      : flattenThemeColor(themeColorWithAlpha(theme["--color-foreground"], wash), composer);
  return {
    projectSurface,
    projectBorder: flattenThemeColor(theme["--color-border"], projectSurface),
    projectActive: flattenThemeColor(theme["--color-primary"], projectSurface),
  };
}
