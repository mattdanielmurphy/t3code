import { create } from "zustand";

/**
 * Which face of a thread is showing. Code and Design are two views of the same thread:
 * same project, run history, composer draft and design picks, so switching never starts a run.
 */
export type ThreadMode = "code" | "design";

interface ThreadModeStoreState {
  readonly byThreadKey: Record<string, ThreadMode>;
  readonly setMode: (threadKey: string, mode: ThreadMode) => void;
  readonly toggle: (threadKey: string) => ThreadMode;
}

export const useThreadModeStore = create<ThreadModeStoreState>()((set, get) => ({
  byThreadKey: {},
  setMode: (threadKey, mode) =>
    set((state) => {
      if ((state.byThreadKey[threadKey] ?? "code") === mode) return state;
      if (mode === "code") {
        const { [threadKey]: _dropped, ...rest } = state.byThreadKey;
        return { byThreadKey: rest };
      }
      return { byThreadKey: { ...state.byThreadKey, [threadKey]: mode } };
    }),
  toggle: (threadKey) => {
    const next: ThreadMode = get().byThreadKey[threadKey] === "design" ? "code" : "design";
    get().setMode(threadKey, next);
    return next;
  },
}));

export const useThreadMode = (threadKey: string | null): ThreadMode =>
  useThreadModeStore((state) => (threadKey ? (state.byThreadKey[threadKey] ?? "code") : "code"));
