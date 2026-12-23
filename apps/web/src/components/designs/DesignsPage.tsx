import { Link } from "@tanstack/react-router";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { T, useGT, Var } from "gt-react";
import { PaletteIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { isElectron } from "../../env";
import { useProject, useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "../../state/environments";
import { useThreadModeStore } from "../../threadModeStore";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SidebarInset } from "../ui/sidebar";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { DesignThumbnail } from "./DesignThumbnail";
import {
  type DesignFilter,
  type EnvironmentDesign,
  filterDesigns,
  useDesigns,
} from "./designsState";

const GRID_CLASS = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-4";

/** Mounts its children while they are on screen or about to be: every drawing is a live page. */
function NearViewport(props: { readonly children: ReactNode }) {
  const [near, setNear] = useState(false);
  const observe = (element: HTMLDivElement) => {
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry?.isIntersecting ?? false),
      { root: element.closest("[data-designs-scroller]"), rootMargin: "600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  };
  return (
    <div
      ref={observe}
      className="flex aspect-16/10 gap-px overflow-hidden border-b border-border/70 bg-muted"
    >
      {near ? props.children : null}
    </div>
  );
}

function DesignCard(props: { readonly design: EnvironmentDesign }) {
  const { design } = props;
  const gt = useGT();
  const project = useProject(scopeProjectRef(design.environmentId, design.projectId));
  const threadKey = scopedThreadKey(scopeThreadRef(design.environmentId, design.threadId));
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId: design.environmentId, threadId: design.threadId }}
      onClick={() =>
        useThreadModeStore.getState().openDesign({
          threadKey,
          attachmentId: design.attachmentId,
          roundTitle: design.kind === "round" ? design.title : null,
        })
      }
      aria-label={gt("{title}, from {thread}", { title: design.title, thread: design.threadTitle })}
      data-testid="design-card"
      className="block min-w-0 overflow-hidden rounded-xl border bg-card outline-hidden transition-[border-color,box-shadow,scale] duration-150 hover:border-foreground/25 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none"
    >
      <NearViewport>
        {design.thumbnails.map((attachmentId) => (
          <DesignThumbnail
            key={attachmentId}
            environmentId={design.environmentId}
            attachmentId={attachmentId}
          />
        ))}
      </NearViewport>
      <div className="flex flex-col gap-1 p-3">
        <div className="flex items-baseline gap-2">
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{design.title}</h2>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            <RelativeTime timestamp={design.updatedAt} />
          </span>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {`${project?.title ?? design.projectTitle} · ${design.threadTitle}`}
        </p>
      </div>
    </Link>
  );
}

function EmptyDesigns(props: { readonly title: ReactNode; readonly description: ReactNode }) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <PaletteIcon />
        </EmptyMedia>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The home for designs: every round and preview made across threads, each opening in its thread. */
export function DesignsPage() {
  const gt = useGT();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const { designs, failed, loading, truncated, retry } = useDesigns(connected);
  const projects = useProjects();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DesignFilter>("all");
  const projectTitles = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const shown = filterDesigns(designs, {
    query,
    filter,
    projectTitle: (design) =>
      projectTitles.get(`${design.environmentId}:${design.projectId}`) ?? design.projectTitle,
  });
  const waiting = loading || connected.length === 0;
  const failedNames = failed
    .map(
      (id) =>
        environments.find((environment) => environment.environmentId === id)?.label ?? String(id),
    )
    .join(", ");
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt("Designs breadcrumb")} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>Designs</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div
          data-designs-scroller="true"
          className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
        >
          <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
            <div className="flex flex-wrap items-center gap-3">
              <InputGroup className="max-w-sm min-w-48 flex-1">
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={gt("Search designs")}
                  placeholder={gt("Search designs…")}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.key !== "Escape" || !query) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setQuery("");
                  }}
                />
              </InputGroup>
              <ToggleGroup
                aria-label={gt("Show")}
                value={[filter]}
                onValueChange={([next]) => {
                  if (next === "all" || next === "round" || next === "preview") setFilter(next);
                }}
              >
                <Toggle value="all">
                  <T context="filter: every design">All</T>
                </Toggle>
                <Toggle value="round">
                  <T context="filter: designs with X or Y choices">Choices</T>
                </Toggle>
                <Toggle value="preview">
                  <T context="filter: designs that are single pages">Previews</T>
                </Toggle>
              </ToggleGroup>
            </div>
            {failed.length > 0 ? (
              <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
                <span>
                  <T>
                    Couldn’t load designs from <Var>{failedNames}</Var>.
                  </T>
                </span>
                <Button size="xs" variant="outline" onClick={retry}>
                  <T>Retry</T>
                </Button>
              </div>
            ) : null}
            {shown.length > 0 ? (
              <div className={GRID_CLASS}>
                {shown.map((design) => (
                  <DesignCard key={`${design.environmentId}:${design.id}`} design={design} />
                ))}
              </div>
            ) : waiting ? (
              <div role="status" aria-label={gt("Loading designs")} className={GRID_CLASS}>
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} shape="card" className="aspect-4/3" />
                ))}
              </div>
            ) : designs.length > 0 ? (
              <EmptyDesigns
                title={<T>No matching designs</T>}
                description={<T>Try another word, or show all of them.</T>}
              />
            ) : failed.length === 0 ? (
              <EmptyDesigns
                title={<T>No designs yet</T>}
                description={
                  <T>Ask for a design in any thread and it shows up here, ready to reopen.</T>
                }
              />
            ) : null}
            {truncated && shown.length > 0 ? (
              <p className="text-center text-xs text-muted-foreground">
                <T>Older designs are still in their threads.</T>
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
