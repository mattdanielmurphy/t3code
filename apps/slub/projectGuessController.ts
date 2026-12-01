// The logic behind the "Send to <Project>" label, with no React and no network of its own, so the
// timing rules are easy to test: when a guess runs, which answer counts, and that a manual pick
// always wins. The hook and store (projectGuessStore.ts) feed it the draft and the real call.

/** The knobs to tweak. */
export const PROJECT_GUESS_TIMING = {
  /** Typing waits this long without a keystroke before a guess is asked for. */
  debounceMs: 700,
  /** Text that grows by at least this much in one step was pasted, so it is guessed at once. */
  pasteChars: 40,
} as const;

export interface GuessProject {
  readonly environmentId: string;
  readonly projectId: string;
}

/** What the draft holds that a guess can use. `attachments` changes whenever an attachment does. */
export interface GuessDraft {
  readonly text: string;
  readonly attachments: string;
  readonly hasImages: boolean;
}

export interface GuessResult {
  readonly projectId: string | null;
  readonly confidence: number;
  readonly reason: string;
}

/** The user's own choice from the menu; it always beats a guess. */
export type GuessChoice =
  | { readonly kind: "project"; readonly project: GuessProject }
  | { readonly kind: "none" };

export interface GuessState {
  /** The project the user left to start this draft; the guess leans toward it. */
  readonly origin: GuessProject | null;
  readonly manual: GuessChoice | null;
  readonly guess: GuessResult | null;
  /** A guess is on its way; the button keeps working meanwhile. */
  readonly pending: boolean;
}

export const EMPTY_GUESS_STATE: GuessState = {
  origin: null,
  manual: null,
  guess: null,
  pending: false,
};

export interface GuessTimers {
  readonly set: (run: () => void, ms: number) => unknown;
  readonly clear: (handle: unknown) => void;
}

const realTimers: GuessTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface GuessController {
  readonly state: () => GuessState;
  /** The draft changed (or may have); decides whether, and when, to ask for a guess. */
  readonly update: (draft: GuessDraft) => void;
  readonly setOrigin: (origin: GuessProject | null) => void;
  /** A manual pick; `null` takes it back so guesses count again. */
  readonly setManual: (choice: GuessChoice | null) => void;
  /** Drops the guess and any request on its way (the draft was sent or went away). */
  readonly reset: () => void;
}

/**
 * One draft's guessing. `ask` is the real call and may take a while: only the newest request's
 * answer is used, and none once the draft is empty or a manual pick exists. `ask` must not throw;
 * a failure is `null`, which is no guess.
 */
export function createGuessController(input: {
  readonly ask: (request: {
    readonly draft: GuessDraft;
    readonly origin: GuessProject | null;
  }) => Promise<GuessResult | null>;
  readonly onChange: (state: GuessState) => void;
  readonly timers?: GuessTimers | undefined;
  readonly debounceMs?: number | undefined;
}): GuessController {
  const timers = input.timers ?? realTimers;
  const debounceMs = input.debounceMs ?? PROJECT_GUESS_TIMING.debounceMs;
  let state = EMPTY_GUESS_STATE;
  let timer: unknown = null;
  let latest = 0;
  let seen: GuessDraft = { text: "", attachments: "", hasImages: false };

  const publish = (next: Partial<GuessState>) => {
    state = { ...state, ...next };
    input.onChange(state);
  };
  const stopTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  // Bumping the counter is what makes an answer on its way stale.
  const invalidate = () => {
    latest += 1;
    stopTimer();
  };

  const run = (draft: GuessDraft) => {
    stopTimer();
    const mine = ++latest;
    publish({ pending: true });
    void input.ask({ draft, origin: state.origin }).then((result) => {
      if (mine !== latest || state.manual !== null) return;
      publish({
        pending: false,
        guess: result !== null && result.projectId !== null ? result : null,
      });
    });
  };

  const isEmpty = (draft: GuessDraft) => draft.text.trim() === "" && draft.attachments === "";

  return {
    state: () => state,
    update: (draft) => {
      const before = seen;
      seen = draft;
      if (draft.text === before.text && draft.attachments === before.attachments) return;
      if (isEmpty(draft)) {
        invalidate();
        if (state.guess !== null || state.pending) publish({ guess: null, pending: false });
        return;
      }
      // A manual pick wins for the rest of this draft; nothing more to ask.
      if (state.manual !== null) return;
      const immediate =
        draft.attachments !== before.attachments ||
        draft.text.length - before.text.length >= PROJECT_GUESS_TIMING.pasteChars;
      if (immediate) {
        run(draft);
        return;
      }
      stopTimer();
      latest += 1;
      timer = timers.set(() => run(draft), debounceMs);
    },
    setOrigin: (origin) => {
      state = { ...state, origin };
      input.onChange(state);
    },
    setManual: (choice) => {
      if (choice !== null) invalidate();
      publish(choice !== null ? { manual: choice, pending: false } : { manual: null });
      // Taking the pick back brings guessing back with the draft as it is now.
      if (choice === null && !isEmpty(seen)) run(seen);
    },
    reset: () => {
      invalidate();
      seen = { text: "", attachments: "", hasImages: false };
      publish({ manual: null, guess: null, pending: false });
    },
  };
}

/** What the button shows: the user's pick, else the guess, else no project. */
export function effectiveChoice(state: GuessState, environmentId: string): GuessChoice {
  if (state.manual !== null) return state.manual;
  if (state.guess?.projectId != null) {
    return { kind: "project", project: { environmentId, projectId: state.guess.projectId } };
  }
  return { kind: "none" };
}
