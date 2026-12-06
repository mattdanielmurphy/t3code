import { useLayoutEffect, useState } from "react";

/** A project as the composer's send reads it: the environment and the project id. */
export interface RenderedProject {
  readonly environmentId: string;
  readonly projectId: string;
}

/**
 * Remembers which project the composer last committed a render with, and lets a send wait until
 * that is the project it wants. The send reads its project from the render, so a draft moved to
 * another project must render once before it is sent, or the thread is created in the old one.
 */
export interface RenderedProjectGate {
  /** Called after every commit, with the project that render used. */
  commit(project: RenderedProject | null): void;
  /**
   * Resolves true once the committed project equals `target()` (read again on every commit, so a
   * later move is followed), or false after `timeoutMs` without that.
   */
  waitFor(target: () => RenderedProject | null, timeoutMs: number): Promise<boolean>;
}

function sameProject(a: RenderedProject | null, b: RenderedProject | null): boolean {
  return (
    a !== null && b !== null && a.environmentId === b.environmentId && a.projectId === b.projectId
  );
}

export function createRenderedProjectGate(): RenderedProjectGate {
  let committed: RenderedProject | null = null;
  const waiters = new Set<() => void>();
  return {
    commit(project) {
      committed = project;
      // A waiter that finishes removes itself; deleting the visited entry is safe mid-loop.
      for (const waiter of waiters) waiter();
    },
    waitFor(target, timeoutMs) {
      if (sameProject(committed, target())) return Promise.resolve(true);
      return new Promise((resolve) => {
        const finish = (rendered: boolean) => {
          waiters.delete(check);
          clearTimeout(timer);
          resolve(rendered);
        };
        const check = () => {
          if (sameProject(committed, target())) finish(true);
        };
        const timer = setTimeout(() => finish(sameProject(committed, target())), timeoutMs);
        waiters.add(check);
      });
    },
  };
}

/**
 * The gate for one composer. Layout effects run after the insertion effects that refresh
 * `useStableCallback`, so when a waiter wakes, the latest send callback already has this project.
 */
export function useRenderedProjectGate(project: RenderedProject | null): RenderedProjectGate {
  const [gate] = useState(createRenderedProjectGate);
  const environmentId = project?.environmentId ?? null;
  const projectId = project?.projectId ?? null;
  useLayoutEffect(() => {
    gate.commit(environmentId === null || projectId === null ? null : { environmentId, projectId });
  });
  return gate;
}

/** How long a moved draft may take to render before the send gives up instead of misfiling it. */
export const RETARGET_RENDER_TIMEOUT_MS = 3_000;

/**
 * After a projectless draft moved to its chosen project: waits for that project's workspace
 * default (if one is loading), then for the composer to render the moved draft. False means it
 * never rendered, and the caller must not send.
 */
export async function waitForRetargetedRender(input: {
  readonly pendingDefault: Promise<void> | null;
  readonly gate: RenderedProjectGate;
  readonly target: () => RenderedProject | null;
  readonly timeoutMs?: number;
}): Promise<boolean> {
  if (input.pendingDefault !== null) await input.pendingDefault;
  return input.gate.waitFor(input.target, input.timeoutMs ?? RETARGET_RENDER_TIMEOUT_MS);
}
