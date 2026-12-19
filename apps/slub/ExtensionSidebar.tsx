import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadSearchSubject } from "@t3tools/client-runtime/state/thread-search";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { threadRecentUse } from "@t3tools/shared/paletteSearch";
import { Link, useNavigate } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import { SharedTooltipTrigger } from "../web/src/components/ui/shared-tooltip";
import { useHandleNewThread } from "../web/src/hooks/useHandleNewThread";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { useClientSettings } from "../web/src/hooks/useSettings";
import { startNewThreadFromContext } from "../web/src/lib/chatThreadActions";
import { useProjects, useVisibleThreadShells } from "../web/src/state/entities";
import {
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../web/src/state/olderSettledShelf";
import { extensionMessage, extensionParentOrigin, postToExtension } from "./extensionFrame";
import { receiveExtensionMessage } from "./extensionPage";

/** Keep the page and tool state current for sends from any composer in the sidebar. */
export function ExtensionSidebarBridge() {
  return extensionParentOrigin() === null ? null : <ExtensionSidebarSession />;
}

function ExtensionSidebarSession() {
  const newThreadContext = useHandleNewThread();
  const scratch = useScratchProject();
  const navigate = useNavigate();
  const [picker, setPicker] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(false);

  const startThread = async () => {
    if (starting) return;
    setStarting(true);
    setError(false);
    try {
      // Sidebar threads start without a project (Matt, 2026-12-18); a project is only the
      // fallback when no environment offers a no-project workspace.
      const { activeThread, activeDraftThread } = newThreadContext;
      const scratchEnvironment = scratch.scratchEnvironmentId(
        activeThread?.environmentId ?? activeDraftThread?.environmentId ?? null,
      );
      if (scratchEnvironment !== null) {
        // openScratchProject reports its own failure in a toast; the picker shows the retry.
        const project = await scratch.openScratchProject(scratchEnvironment);
        if (!project) throw new Error("No project-free workspace");
        await newThreadContext.handleNewThread(scopeProjectRef(project.environmentId, project.id));
      } else if (
        !(await startNewThreadFromContext({
          ...newThreadContext,
          activeThread: activeThread ?? undefined,
        }))
      ) {
        await navigate({ to: "/" });
      }
      setPicker(false);
    } catch {
      setError(true);
      setPicker(true);
    } finally {
      setStarting(false);
    }
  };

  const onMessage = useEffectEvent((event: MessageEvent) => {
    receiveExtensionMessage(event);
    const message = extensionMessage(event);
    if (message?.type === "new-thread") void startThread();
    if (message?.type === "tab-switched") setPicker(true);
  });

  useEffect(() => {
    const receive = (event: MessageEvent) => onMessage(event);
    window.addEventListener("message", receive);
    postToExtension({ type: "page-hello" });
    postToExtension({ type: "threads-ready" });
    return () => window.removeEventListener("message", receive);
  }, []);

  if (!picker) return null;
  return (
    <Dialog open onOpenChange={setPicker}>
      <DialogPopup
        bottomStickOnMobile={false}
        style={{ maxWidth: "min(32rem, calc(100vw - 2rem))" }}
      >
        <DialogHeader className="gap-3 px-4 py-4">
          <DialogTitle className="pr-9 text-base">Choose a thread</DialogTitle>
          <DialogAction className="self-start" size="sm" onClick={startThread} disabled={starting}>
            New thread
          </DialogAction>
          {error && <p role="alert">Couldn’t open a new thread. Try again.</p>}
        </DialogHeader>
        <RecentThreads onChoose={() => setPicker(false)} />
      </DialogPopup>
    </Dialog>
  );
}

function RecentThreads({ onChoose }: { onChoose: () => void }) {
  const [limit, setLimit] = useState(20);
  const projects = useProjects();
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const projectByKey = new Map(
    projects.map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      project,
    ]),
  );
  const threads = useVisibleThreadShells()
    .filter((thread) => thread.archivedAt == null)
    .toSorted(
      (a, b) =>
        threadRecentUse(threadSearchSubject(b, null)) -
        threadRecentUse(threadSearchSubject(a, null)),
    );
  const older = useOlderSettledShelf({
    scopes: [...new Set(projects.map((project) => project.environmentId))].map((environmentId) => ({
      environmentId,
      projectIds: null,
    })),
    expanded: true,
    visibleCount: limit,
  });
  useOlderSettledShelfGrowth(older, threads);
  const renderGroups = (entries: ReadonlyArray<EnvironmentThreadShell>) => {
    const groups = new Map<string, { title: string; threads: EnvironmentThreadShell[] }>();
    for (const thread of entries) {
      const projectKey = scopedProjectKey(scopeProjectRef(thread.environmentId, thread.projectId));
      const project = projectByKey.get(projectKey);
      const key = project ? deriveLogicalProjectKeyFromSettings(project, grouping) : projectKey;
      const group = groups.get(key);
      if (group) group.threads.push(thread);
      else groups.set(key, { title: project?.title ?? "Unknown project", threads: [thread] });
    }
    return Array.from(groups, ([key, group]) => (
      <section key={key}>
        <h3 className="mb-1 px-2 text-xs font-medium text-muted-foreground">{group.title}</h3>
        {group.threads.map((thread) => (
          <Button
            key={`${thread.environmentId}:${thread.id}`}
            variant="ghost"
            size="sm-multiline"
            className="w-full justify-start wrap-anywhere text-left"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: thread.environmentId, threadId: thread.id }}
                onClick={onChoose}
              />
            }
          >
            {thread.title}
          </Button>
        ))}
      </section>
    ));
  };

  return (
    <div
      className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4"
      style={{ maxHeight: "min(17rem, 55dvh)" }}
      tabIndex={0}
      role="region"
      aria-label="Recent threads"
      onScroll={(event) => {
        const list = event.currentTarget;
        if (list.scrollTop + list.clientHeight < list.scrollHeight - 48) return;
        if (!older.loading && (threads.length > limit || older.unloadedCount(threads) > 0)) {
          setLimit(limit + 20);
        }
      }}
    >
      <h2 className="px-2 text-sm font-medium">Recent threads</h2>
      {threads.length === 0 && !older.loading && (
        <p className="px-2 text-sm text-muted-foreground">No recent threads yet.</p>
      )}
      {renderGroups(threads.slice(0, 5))}
      {threads.length > 5 && (
        <>
          <h2 className="border-t px-2 pt-3 text-sm font-medium">Older threads</h2>
          {renderGroups(threads.slice(5, limit))}
        </>
      )}
      {older.loading && <p className="px-2 text-sm text-muted-foreground">Loading threads…</p>}
      {older.failed && (
        <Button size="sm" onClick={older.retry}>
          Retry loading threads
        </Button>
      )}
    </div>
  );
}

export function ExtensionToolbarButtons() {
  if (extensionParentOrigin() === null) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          className="shrink-0"
          variant="ghost"
          size="icon-sm"
          aria-label="Sidebar settings"
          data-slub-sidebar-settings
          onClick={() => postToExtension({ type: "open-settings" })}
        >
          <SettingsIcon className="size-4" />
        </Button>
      }
      label="Sidebar settings: browser tools, userscripts, dark mode"
      side="bottom"
    />
  );
}
