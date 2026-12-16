// Wait while the user is still typing: a message sent to an idle thread waits a moment before its
// turn starts. If the user keeps typing, it keeps waiting, and anything else sent to the thread
// meanwhile is folded into that one message, so the agent answers everything at once.
//
// Pure module (no DOM or React imports); TypingHoldBanner.tsx renders the hold.

export interface TypingHoldTimings {
  /** With an empty composer, how long after the last change the message goes. */
  readonly graceMs: number;
  /** With text in the composer, how long after the last keystroke the message goes anyway. */
  readonly typingIdleMs: number;
  /** The longest a message ever waits. */
  readonly maxMs: number;
}

export const DEFAULT_TYPING_HOLD_TIMINGS: TypingHoldTimings = {
  graceMs: 1_500,
  typingIdleMs: 8_000,
  maxMs: 90_000,
};

let timings: TypingHoldTimings = DEFAULT_TYPING_HOLD_TIMINGS;

/** How long a send waits for an earlier held message to start before going anyway. */
const ORDER_WAIT_LIMIT_MS = 30_000;

/** Tests shorten the waits; pass nothing to restore the defaults. */
export function setTypingHoldTimingsForTests(next?: Partial<TypingHoldTimings>): void {
  timings = { ...DEFAULT_TYPING_HOLD_TIMINGS, ...next };
}

/** When a hold lets its message go, given what the composer looks like now. */
export function typingHoldDueAt(
  state: {
    readonly startedAt: number;
    readonly lastActivityAt: number;
    readonly composerHasContent: boolean;
  },
  t: TypingHoldTimings = timings,
): number {
  const idle = state.composerHasContent ? t.typingIdleMs : t.graceMs;
  return Math.min(state.startedAt + t.maxMs, state.lastActivityAt + idle);
}

/** One message waiting to go. */
export interface TypingHoldPart<A, C> {
  readonly messageId: string;
  /** Empty for an attachment-only message, so no filler prompt is folded in. */
  readonly text: string;
  readonly attachments: ReadonlyArray<A>;
  readonly context: C | undefined;
}

/** What the composer of the held thread is doing. */
export interface ComposerActivity {
  hasContent(): boolean;
  /** Calls back on every change to the composer's text or attachments. */
  subscribe(onChange: () => void): () => void;
}

export type TypingHoldEntry<A, C, R> =
  /** Not held: send as usual. */
  | { readonly kind: "none" }
  /** This send leads: it goes with every follower's part folded in, then reports its result. */
  | {
      readonly kind: "lead";
      readonly followers: ReadonlyArray<TypingHoldPart<A, C>>;
      settle(result: R): void;
    }
  /** Folded into the leading message; resolves with that message's send result. */
  | { readonly kind: "follow"; readonly outcome: Promise<R> };

export const NO_TYPING_HOLD = { kind: "none" } as const;

/** What the composer banner shows for a thread. */
export interface TypingHoldSnapshot {
  readonly messageCount: number;
  readonly typing: boolean;
}

interface Hold<A, C, R> {
  open: boolean;
  readonly startedAt: number;
  lastActivityAt: number;
  composerHasContent: boolean;
  readonly followers: Array<TypingHoldPart<A, C>>;
  readonly outcome: Promise<R>;
  resolveOutcome(result: R): void;
  release(): void;
  touch(): void;
}

const holds = new Map<string, Hold<any, any, any>>();
const snapshots = new Map<string, TypingHoldSnapshot>();
const listeners = new Set<() => void>();

function publish(threadKey: string): void {
  const hold = holds.get(threadKey);
  if (hold?.open) {
    snapshots.set(threadKey, {
      messageCount: hold.followers.length + 1,
      typing: hold.composerHasContent,
    });
  } else {
    snapshots.delete(threadKey);
  }
  for (const listener of listeners) listener();
}

export function subscribeTypingHolds(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readTypingHold(threadKey: string): TypingHoldSnapshot | null {
  return snapshots.get(threadKey) ?? null;
}

/** Sends a held message now ("Send now"). */
export function releaseTypingHold(threadKey: string): void {
  holds.get(threadKey)?.release();
}

/**
 * Called by a send just before its turn starts. A foldable send leads a new hold (pausing so the
 * composer can send again) or joins an open one; any other send releases a waiting message and
 * waits for it, so turns keep send order.
 */
export async function enterTypingHold<A, C, R>(input: {
  readonly threadKey: string;
  readonly foldable: boolean;
  readonly part: TypingHoldPart<A, C>;
  readonly activity: ComposerActivity;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly now?: () => number;
}): Promise<TypingHoldEntry<A, C, R>> {
  const now = input.now ?? Date.now;
  const existing = holds.get(input.threadKey) as Hold<A, C, R> | undefined;
  if (existing) {
    if (existing.open && input.foldable) {
      existing.followers.push(input.part);
      input.pause();
      existing.touch();
      return { kind: "follow", outcome: existing.outcome };
    }
    existing.release();
    // A leader that never reports back must not block the thread's later sends for good.
    await Promise.race([
      existing.outcome.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, ORDER_WAIT_LIMIT_MS)),
    ]);
    if (holds.get(input.threadKey) === existing) holds.delete(input.threadKey);
    return NO_TYPING_HOLD;
  }
  if (!input.foldable) return NO_TYPING_HOLD;

  let resolveOutcome!: (result: R) => void;
  const outcome = new Promise<R>((resolve) => {
    resolveOutcome = resolve;
  });
  let releaseNow!: () => void;
  const released = new Promise<void>((resolve) => {
    releaseNow = resolve;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startedAt = now();
  const hold: Hold<A, C, R> = {
    open: true,
    startedAt,
    lastActivityAt: startedAt,
    composerHasContent: input.activity.hasContent(),
    followers: [],
    outcome,
    resolveOutcome: (result) => {
      if (holds.get(input.threadKey) === hold) holds.delete(input.threadKey);
      resolveOutcome(result);
    },
    release: () => {
      if (!hold.open) return;
      hold.open = false;
      if (timer !== undefined) clearTimeout(timer);
      publish(input.threadKey);
      releaseNow();
    },
    touch: () => {
      hold.lastActivityAt = now();
      hold.composerHasContent = input.activity.hasContent();
      schedule();
      publish(input.threadKey);
    },
  };
  const schedule = () => {
    if (!hold.open) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(hold.release, Math.max(0, typingHoldDueAt(hold, timings) - now()));
  };
  holds.set(input.threadKey, hold);
  const unsubscribe = input.activity.subscribe(() => {
    if (hold.open) hold.touch();
  });
  input.pause();
  schedule();
  publish(input.threadKey);
  try {
    await released;
  } finally {
    unsubscribe();
  }
  input.resume();
  let settled = false;
  return {
    kind: "lead",
    followers: [...hold.followers],
    settle: (result) => {
      if (settled) return;
      settled = true;
      hold.resolveOutcome(result);
    },
  };
}

/** The message a leader sends: every part's text, attachments and context, in send order. */
export function foldTypingHoldParts<A, C extends { readonly records: ReadonlyArray<unknown> }>(
  lead: TypingHoldPart<A, C>,
  followers: ReadonlyArray<TypingHoldPart<A, C>>,
  fallbackText: string,
): {
  readonly text: string;
  readonly attachments: ReadonlyArray<A>;
  readonly context: C | undefined;
} {
  if (followers.length === 0) {
    return { text: fallbackText, attachments: lead.attachments, context: lead.context };
  }
  const parts = [lead, ...followers];
  const text = parts
    .map((part) => part.text.trim())
    .filter((partText) => partText.length > 0)
    .join("\n\n");
  const contexts = parts.flatMap((part) => (part.context === undefined ? [] : [part.context]));
  const first = contexts[0];
  return {
    text: text.length > 0 ? text : fallbackText,
    attachments: parts.flatMap((part) => part.attachments),
    context:
      first === undefined
        ? undefined
        : { ...first, records: contexts.flatMap((context) => context.records) },
  };
}
