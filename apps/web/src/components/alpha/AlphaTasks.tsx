import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Link, Navigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { ListTodoIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { AlphaTag } from "../../../../slub/AlphaTag";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useThreadShell,
  useVisibleThreadShells,
} from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { resolveThreadLastVisitedAt, sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarContent, SidebarInset, useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { TASK_STATUS_LABELS, taskStatus, type TaskStatus } from "./taskStatus";

const STATUS_ORDER = ["needs-you", "working", "waiting", "open", "done"] as const;

const scheduleLists = environmentAtomList("alpha-task-schedules", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

const refFor = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);

function useTaskGroups(threads: readonly EnvironmentThreadShell[]) {
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const now = `${useNowMinute()}:00.000Z`;
  const groups: Record<TaskStatus, EnvironmentThreadShell[]> = {
    "needs-you": [],
    working: [],
    waiting: [],
    open: [],
    done: [],
    archived: [],
    scheduled: [],
  };
  for (const thread of [...threads].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  )) {
    const visited = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      localVisits[scopedThreadKey(refFor(thread))],
    );
    groups[taskStatus(thread, visited, now)].push(thread);
  }
  return groups;
}

export function AlphaTaskSidebar() {
  const gt = useGT();
  const messages = useMessages();
  const activeRef = useThreadRouteRef();
  const activeKey = activeRef === null ? null : scopedThreadKey(activeRef);
  const { setOpenMobile } = useSidebar();
  const threads = useVisibleThreadShells();
  const projects = useProjects();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const groups = useTaskGroups(threads);
  const { handleNewThread, defaultProjectRef } = useHandleNewThread();
  const orderedProjects = sortScopedProjectsForSidebar(
    projects.filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  );
  const selectedProject = orderedProjects.find(
    (project) =>
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)) === selectedKey,
  );
  const selectedRef = selectedProject
    ? scopeProjectRef(selectedProject.environmentId, selectedProject.id)
    : null;
  const newTaskProject = selectedRef ?? defaultProjectRef;
  function inProject(thread: EnvironmentThreadShell) {
    return (
      selectedRef === null ||
      (thread.environmentId === selectedRef.environmentId &&
        thread.projectId === selectedRef.projectId)
    );
  }
  const hasDisplayedTasks = STATUS_ORDER.some((status) =>
    groups[status].some((thread) => status === "needs-you" || inProject(thread)),
  );

  return (
    <>
      <div className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center pl-(--workspace-titlebar-content-left)">
        <span className="flex items-center gap-1.5 font-medium text-sm">
          <ListTodoIcon aria-hidden className="size-4" />
          <T>Tasks</T>
        </span>
      </div>
      <AlphaTag />
      <div className="flex items-center gap-2 px-3 py-2">
        <Select
          items={[
            { value: "", label: gt("All projects") },
            ...orderedProjects.map((project) => ({
              value: scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
              label: project.isScratch ? gt("No project") : project.title,
            })),
          ]}
          value={selectedRef ? scopedProjectKey(selectedRef) : ""}
          onValueChange={(value) => setSelectedKey(value || null)}
        >
          <SelectTrigger
            size="sm"
            className="min-w-0 flex-1"
            aria-label={gt("Filter tasks by project")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="">
              <T>All projects</T>
            </SelectItem>
            {orderedProjects.map((project) => {
              const key = scopedProjectKey(scopeProjectRef(project.environmentId, project.id));
              return (
                <SelectItem key={key} value={key}>
                  <ProjectFavicon project={project} className="size-4 shrink-0" />
                  {project.isScratch ? gt("No project") : project.title}
                </SelectItem>
              );
            })}
          </SelectPopup>
        </Select>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt("New task")}
          disabled={newTaskProject === null}
          onClick={() => {
            if (newTaskProject === null) return;
            setOpenMobile(false);
            void handleNewThread(newTaskProject).catch(() =>
              toastManager.add({ type: "error", title: gt("Could not open a new task") }),
            );
          }}
        >
          <PlusIcon />
        </Button>
      </div>
      <SidebarContent>
        <div className="flex flex-col gap-4 px-3 py-2">
          {STATUS_ORDER.map((status) => {
            const rows = status === "needs-you" ? groups[status] : groups[status].filter(inProject);
            if (rows.length === 0) return null;
            return (
              <section key={status} aria-label={messages(TASK_STATUS_LABELS[status])}>
                <h2 className="px-2 pb-1 font-medium text-sidebar-foreground/70 text-xs">
                  {messages(TASK_STATUS_LABELS[status])}
                </h2>
                <ul>
                  {rows.map((thread) => {
                    const ref = refFor(thread);
                    const key = scopedThreadKey(ref);
                    const active = key === activeKey;
                    const project = orderedProjects.find(
                      (candidate) =>
                        candidate.environmentId === thread.environmentId &&
                        candidate.id === thread.projectId,
                    );
                    return (
                      <li key={key}>
                        <Button
                          render={
                            <Link
                              to="/$environmentId/$threadId"
                              params={buildThreadRouteParams(ref)}
                            />
                          }
                          aria-current={active ? "page" : undefined}
                          variant={active ? "secondary" : "ghost"}
                          size="sm"
                          className="h-auto min-h-8 w-full justify-start gap-2 px-2 py-1.5 text-left"
                          onClick={() => setOpenMobile(false)}
                        >
                          {project ? (
                            <ProjectFavicon project={project} className="size-4 shrink-0" />
                          ) : null}
                          <span className="min-w-0 truncate" dir="auto">
                            {thread.title}
                          </span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {!hasDisplayedTasks ? (
            <p className="px-2 text-sidebar-foreground/70 text-xs">
              <T>No open tasks</T>
            </p>
          ) : null}
          <ScheduledTasks projectRef={selectedRef} />
        </div>
      </SidebarContent>
    </>
  );
}

function ScheduledTasks({ projectRef }: { projectRef: ReturnType<typeof scopeProjectRef> | null }) {
  const gt = useGT();
  const environmentIds = useConnectedEnvironmentIds().filter(
    (id) => projectRef === null || projectRef.environmentId === id,
  );
  const queries = useAtomValue(scheduleLists(environmentIdsKey(environmentIds)));
  const { setOpenMobile } = useSidebar();
  const rows = queries.flatMap((query, index) =>
    (AsyncResult.getOrElse(query, () => null)?.tasks ?? [])
      .filter(
        (task) =>
          task.enabled &&
          task.nextRunAt !== null &&
          !task.blockedByPolicy &&
          (projectRef === null || task.projectId === projectRef.projectId),
      )
      .map((task) => ({ task, environmentId: environmentIds[index]! })),
  );
  if (rows.length === 0) return null;
  return (
    <section aria-label={gt("Scheduled")}>
      <h2 className="px-2 pb-1 font-medium text-sidebar-foreground/70 text-xs">
        <T>Scheduled</T>
      </h2>
      <ul>
        {rows.map(({ task, environmentId }) => (
          <li key={JSON.stringify([environmentId, task.id])}>
            <Button
              render={
                <Link to="/settings/scheduled-tasks" search={{ environmentId, taskId: task.id }} />
              }
              variant="ghost"
              size="sm"
              className="w-full justify-start px-2"
              onClick={() => setOpenMobile(false)}
            >
              <span className="min-w-0 truncate" dir="auto">
                {task.title}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AlphaTaskLanding() {
  const gt = useGT();
  const threads = useVisibleThreadShells();
  const loaded = useAllEnvironmentShellsBootstrapped();
  const groups = useTaskGroups(threads);
  const first = groups.working[0] ?? groups["needs-you"][0] ?? groups.open[0] ?? groups.waiting[0];
  if (first)
    return (
      <Navigate
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(refFor(first))}
        replace
      />
    );
  return (
    <SidebarInset role="main" aria-label={gt("Task view")} className="h-dvh min-h-0">
      <WorkspacePageHeader electron />
      {loaded ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              <T>Task view</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Choose a task from the list or start a new one.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
    </SidebarInset>
  );
}

export function AlphaTaskStatus({ threadRef }: { threadRef: ReturnType<typeof scopeThreadRef> }) {
  const messages = useMessages();
  const thread = useThreadShell(threadRef);
  const now = `${useNowMinute()}:00.000Z`;
  const key = scopedThreadKey(threadRef);
  const localVisit = useUiStateStore((state) => state.threadLastVisitedAtById[key]);
  if (!thread) return null;
  const status = taskStatus(
    thread,
    resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisit),
    now,
  );
  return (
    <Badge size="sm" variant={status === "needs-you" ? "warning" : "secondary"}>
      {messages(TASK_STATUS_LABELS[status])}
    </Badge>
  );
}
