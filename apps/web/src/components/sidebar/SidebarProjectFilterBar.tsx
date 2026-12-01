import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";

export function SidebarProjectFilterBar(props: {
  readonly projects: readonly (ComponentProps<typeof ProjectFavicon>["project"] & {
    readonly projectKey: string;
    readonly displayName: string;
  })[];
  readonly onOpenPicker: () => void;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  if (props.projects.length === 0) return null;
  const names = props.projects.map((project) => project.displayName).join(", ");
  const visibleNames = props.projects
    .slice(0, 2)
    .map((project) => project.displayName)
    .join(", ");
  const remainingCount = props.projects.length - 2;

  return (
    <div className="flex min-w-0 items-center gap-1 px-1 py-0.5">
      <div className="min-w-0 flex-1">
        <Button
          variant="ghost-muted"
          size="xs"
          className="max-w-full"
          aria-label={gt("Projects: {projects}", { projects: names })}
          onClick={props.onOpenPicker}
        >
          <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
            {props.projects.slice(0, 2).map((project) => (
              <ProjectFavicon key={project.projectKey} project={project} className="size-3.5" />
            ))}
          </span>
          <span className="truncate">{visibleNames}</span>
          {remainingCount > 0 ? <span>+{remainingCount}</span> : null}
        </Button>
      </div>
      <div className="shrink-0">
        <Button
          variant="ghost"
          size="xs"
          aria-label={gt("Show all projects")}
          onClick={props.onClear}
        >
          <XIcon />
          <T>Show all</T>
        </Button>
      </div>
    </div>
  );
}
