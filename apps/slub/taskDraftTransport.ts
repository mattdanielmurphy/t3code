import {
  AuthEnvironmentMaintainScope,
  sessionGrantsScope,
  type AuthSessionState,
  type EnvironmentId,
} from "@t3tools/contracts";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import type {
  TaskDraft,
  TaskDraftChange,
  TaskDraftSave,
  TaskDraftEvent,
} from "./taskDraftContract.ts";
import type { TaskDraftBridge } from "./taskDraftBridge.ts";

type Input<A> = { readonly environmentId: EnvironmentId; readonly input: A };
export interface TaskDraftCommands {
  readonly slubTaskDraftSave: AtomCommand<Input<TaskDraftSave>, TaskDraft, unknown>;
  readonly slubTaskDraftChange: AtomCommand<Input<TaskDraftChange>, TaskDraft, unknown>;
  readonly slubTaskDraftsLive: (
    input: Input<Record<string, never>>,
  ) => Atom.Atom<AsyncResult.AsyncResult<TaskDraftEvent, unknown>>;
}

// These methods are introduced into the shared runtime by the exact source overlay.
export const taskDraftCommands = (server: unknown) => server as TaskDraftCommands;

export function taskDraftRequests(
  registry: AtomRegistry.AtomRegistry,
  commands: TaskDraftCommands,
) {
  const run = async <A>(
    command: AtomCommand<Input<A>, TaskDraft, unknown>,
    environmentId: string,
    input: A,
  ) => {
    const result = await runAtomCommand(
      registry,
      command,
      { environmentId: environmentId as EnvironmentId, input },
      { reportFailure: false, reportDefect: false },
    );
    if (result._tag !== "Success") throw new Error("Draft server unavailable");
    return result.value;
  };
  return {
    save: (environmentId: string, input: TaskDraftSave) =>
      run(commands.slubTaskDraftSave, environmentId, input),
    change: (environmentId: string, input: TaskDraftChange) =>
      run(commands.slubTaskDraftChange, environmentId, input),
  };
}

export function installTaskDraftTransport(options: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly catalog: Atom.Atom<{ readonly entries: ReadonlyMap<EnvironmentId, unknown> }>;
  readonly session: (
    id: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
  readonly commands: TaskDraftCommands;
  readonly bridge: TaskDraftBridge;
}) {
  const subscriptions = new Map<EnvironmentId, () => void>();
  const permitted = Atom.make((get) =>
    [...get(options.catalog).entries.keys()].filter((id) => {
      const session = get(options.session(id));
      return (
        AsyncResult.isSuccess(session) &&
        sessionGrantsScope(session.value, AuthEnvironmentMaintainScope)
      );
    }),
  );
  const stop = options.registry.subscribe(
    permitted,
    (ids) => {
      for (const [id, unsubscribe] of subscriptions)
        if (!ids.includes(id)) {
          unsubscribe();
          subscriptions.delete(id);
        }
      for (const environmentId of ids) {
        if (subscriptions.has(environmentId)) continue;
        let queue = Promise.resolve();
        subscriptions.set(
          environmentId,
          options.registry.subscribe(
            options.commands.slubTaskDraftsLive({ environmentId, input: {} }),
            (result) => {
              if (AsyncResult.isSuccess(result))
                queue = queue
                  .catch(() => {})
                  .then(() => options.bridge.receive(environmentId, result.value));
            },
            { immediate: true },
          ),
        );
      }
    },
    { immediate: true },
  );
  return () => {
    stop();
    for (const unsubscribe of subscriptions.values()) unsubscribe();
  };
}
