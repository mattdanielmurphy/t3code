import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { DesignSummary, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { foldSearchQuery, rankSearchItems, scoreSearchTerms } from "@t3tools/shared/paletteSearch";
import { AsyncResult, Atom } from "effect/reactivity";

import { orchestrationEnvironment } from "~/state/orchestration";

export interface EnvironmentDesign extends DesignSummary {
  readonly environmentId: EnvironmentId;
}

export type DesignFilter = "all" | DesignSummary["kind"];

const NO_DESIGNS: ReadonlyArray<DesignSummary> = [];

/** Every connected environment's designs, newest first. One that fails leaves the others showing. */
const designsAtom = Atom.family((environmentIdsKey: string) =>
  Atom.make((get) => {
    const environmentIds = JSON.parse(environmentIdsKey) as ReadonlyArray<EnvironmentId>;
    const designs: EnvironmentDesign[] = [];
    const failed: EnvironmentId[] = [];
    let loading = false;
    let truncated = false;
    for (const environmentId of environmentIds) {
      const result = get(orchestrationEnvironment.designs({ environmentId, input: {} }));
      const data = AsyncResult.getOrElse(result, () => null);
      if (data !== null) {
        truncated ||= data.truncated;
        for (const design of data.designs) designs.push({ ...design, environmentId });
      } else if (result._tag === "Failure" && !result.waiting) failed.push(environmentId);
      else loading = true;
    }
    designs.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return { designs, failed, loading, truncated };
  }).pipe(Atom.withLabel(`web:designs:${environmentIdsKey}`)),
);

const retryAtom = Atom.family((environmentIdsKey: string) =>
  Atom.readable(
    () => null,
    (refresh) => {
      for (const environmentId of JSON.parse(environmentIdsKey) as ReadonlyArray<EnvironmentId>)
        refresh(orchestrationEnvironment.designs({ environmentId, input: {} }));
    },
  ),
);

export function useDesigns(environmentIds: ReadonlyArray<EnvironmentId>) {
  const key = JSON.stringify(environmentIds);
  const state = useAtomValue(designsAtom(key));
  return { ...state, retry: useAtomRefresh(retryAtom(JSON.stringify(state.failed))) };
}

/** One thread's designs, including those in history its timeline has not loaded. */
export function useThreadDesigns(threadRef: ScopedThreadRef): ReadonlyArray<DesignSummary> {
  const result = useAtomValue(
    orchestrationEnvironment.designs({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  return AsyncResult.getOrElse(result, () => null)?.designs ?? NO_DESIGNS;
}

/** Best match first while searching, otherwise the given order. */
export function filterDesigns<T extends Pick<DesignSummary, "kind" | "title" | "threadTitle">>(
  designs: ReadonlyArray<T>,
  input: {
    readonly query: string;
    readonly filter: DesignFilter;
    readonly projectTitle: (design: T) => string;
  },
): ReadonlyArray<T> {
  const kept =
    input.filter === "all" ? designs : designs.filter((design) => design.kind === input.filter);
  const query = foldSearchQuery(input.query);
  if (query === "") return kept;
  return rankSearchItems(kept, (design, options) =>
    scoreSearchTerms(
      query,
      [`${design.title} ${design.threadTitle} ${input.projectTitle(design)}`],
      options,
    ),
  ).map(({ item }) => item);
}
