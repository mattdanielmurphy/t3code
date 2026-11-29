import { voteValueFor } from "./voteSafety.ts";

export const FEEDBACK_URL = "https://feedback.slub.cc";
export const DEFAULT_VOTE_KIND = "default-vote";
const STORAGE_KEY = "slub.defaultVotes.v1";
const REQUEST_TIMEOUT_MS = 8_000;
const RETRY_FIRST_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;

interface StoredVote {
  readonly value?: unknown;
  /** True once the server has the vote. */
  readonly sent: boolean;
  /** The person took the vote back; the server still has to be told. */
  readonly withdrawn: boolean;
}

interface Stored {
  readonly installId: string;
  readonly votes: Readonly<Record<string, StoredVote>>;
}

export interface VoteStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface VoteClientOptions {
  readonly storage: VoteStorage | undefined;
  readonly fetch: typeof fetch;
  readonly appVersion: string;
  readonly baseUrl?: string;
  readonly randomId?: () => string;
  /** Runs `work` later; the default is a plain timer. Tests pass their own. */
  readonly schedule?: (work: () => void, delayMs: number) => void;
}

function readStored(storage: VoteStorage | undefined): Stored | undefined {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return undefined;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    return typeof parsed.installId === "string" && parsed.votes !== undefined
      ? { installId: parsed.installId, votes: parsed.votes }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Anonymous "I think this should be the default" votes. A vote carries the setting key, the value
 * only when `voteValueFor` allows it, the app version and a random install id. Failures are
 * silent: the vote stays queued and goes out on a later flush.
 */
function randomInstallId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createVoteClient(options: VoteClientOptions) {
  const baseUrl = options.baseUrl ?? FEEDBACK_URL;
  const newId = options.randomId ?? randomInstallId;
  const schedule =
    options.schedule ?? ((work: () => void, delayMs: number) => void setTimeout(work, delayMs));
  const listeners = new Set<() => void>();
  let state: Stored = readStored(options.storage) ?? { installId: newId(), votes: {} };
  let flushing = false;
  let retryDelay = RETRY_FIRST_MS;
  let retryScheduled = false;
  let snapshot: ReadonlySet<string> = visibleKeys(state);

  function visibleKeys(from: Stored): ReadonlySet<string> {
    return new Set(
      Object.entries(from.votes)
        .filter(([, vote]) => !vote.withdrawn)
        .map(([key]) => key),
    );
  }

  function commit(next: Stored) {
    state = next;
    try {
      options.storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // A full or blocked store only costs the retry after a restart.
    }
    snapshot = visibleKeys(next);
    for (const listener of listeners) listener();
  }

  function update(key: string, vote: StoredVote | undefined) {
    const { [key]: _removed, ...rest } = state.votes;
    commit({ ...state, votes: vote === undefined ? rest : { ...rest, [key]: vote } });
  }

  async function send(method: "POST" | "DELETE", key: string, value: unknown) {
    const body =
      method === "POST"
        ? {
            kind: DEFAULT_VOTE_KIND,
            key,
            ...(value === undefined ? {} : { value }),
            appVersion: options.appVersion,
            installId: state.installId,
          }
        : { kind: DEFAULT_VOTE_KIND, key, installId: state.installId };
    const response = await options.fetch(`${baseUrl}/vote`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // A request the server rejects as malformed will never succeed, so it is not retried.
    return response.ok || response.status === 400 || response.status === 413;
  }

  async function flush(): Promise<void> {
    if (flushing) return;
    flushing = true;
    let failed = false;
    try {
      for (const [key, vote] of Object.entries(state.votes)) {
        if (vote.sent && !vote.withdrawn) continue;
        try {
          if (vote.withdrawn) {
            // A vote that never reached the server has nothing to withdraw.
            if (!vote.sent || (await send("DELETE", key, undefined))) update(key, undefined);
            else failed = true;
          } else if (await send("POST", key, vote.value)) {
            update(key, { ...vote, sent: true });
          } else {
            failed = true;
          }
        } catch {
          failed = true;
        }
      }
    } finally {
      flushing = false;
    }
    if (!failed) {
      retryDelay = RETRY_FIRST_MS;
    } else if (!retryScheduled) {
      retryScheduled = true;
      const delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
      schedule(() => {
        retryScheduled = false;
        void flush();
      }, delay);
    }
  }

  return {
    installId: () => state.installId,
    /** The keys the person has voted for and not taken back. */
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hasVoted: (key: string) => snapshot.has(key),
    castVote(key: string, value: unknown): Promise<void> {
      update(key, { ...voteValueFor(key, value), sent: false, withdrawn: false });
      return flush();
    },
    withdrawVote(key: string): Promise<void> {
      const existing = state.votes[key];
      if (existing === undefined) return Promise.resolve();
      update(key, { ...existing, withdrawn: true });
      return flush();
    },
    flush,
  };
}

export type VoteClient = ReturnType<typeof createVoteClient>;
