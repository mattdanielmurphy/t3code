import { useAtomValue } from "@effect/atom-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { useMemo } from "react";
import { flattenThemeColor, type MobileThemeVariables } from "../lib/mobileTheme";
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

export function createProjectFieldTheme(theme: MobileThemeVariables) {
  const composer = flattenThemeColor(theme["--color-composer-surface"], theme["--color-screen"]);
  const projectSurface = flattenThemeColor(theme["--color-subtle"], composer);
  return {
    projectSurface,
    projectBorder: flattenThemeColor(theme["--color-border"], projectSurface),
    projectActive: flattenThemeColor(theme["--color-primary"], projectSurface),
  };
}
