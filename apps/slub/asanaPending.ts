/**
 * Cards waiting for their thread's first send. A draft opened from a card has a thread id but no
 * server thread yet; linking it then would leave a link for a thread that may never exist. The
 * link is made when the thread appears, and an abandoned draft never makes one.
 */

export type PendingCard = { readonly projectId: string; readonly taskGid: string };

export type ThreadKey = { readonly environmentId: string; readonly threadId: string };

export type FirstSendLinkDeps = {
  /** Calls `onExists` once the server has the thread (at once if it already does). */
  readonly watchThread: (ref: ThreadKey, onExists: () => void) => () => void;
  readonly link: (ref: ThreadKey, card: PendingCard) => void;
};

const keyOf = (ref: ThreadKey) => `${ref.environmentId}\u0000${ref.threadId}`;

export function createFirstSendLinks(deps: FirstSendLinkDeps) {
  const waiting = new Map<string, { readonly stop: () => void }>();

  const cancel = (ref: ThreadKey) => {
    const key = keyOf(ref);
    waiting.get(key)?.stop();
    waiting.delete(key);
  };

  const register = (ref: ThreadKey, card: PendingCard) => {
    cancel(ref);
    const key = keyOf(ref);
    let settled = false;
    const stop = deps.watchThread(ref, () => {
      if (settled) return;
      settled = true;
      const entry = waiting.get(key);
      waiting.delete(key);
      entry?.stop();
      deps.link(ref, card);
    });
    // The thread may already exist, in which case `watchThread` fired before `stop` came back.
    if (settled) stop();
    else waiting.set(key, { stop });
  };

  return { register, cancel, size: () => waiting.size };
}

/**
 * The composer text for a draft opened from a card. The card's text always lands: it replaces a
 * blank composer, and goes above anything already typed rather than over it.
 */
export function mergeCardPrompt(existing: string, cardPrompt: string): string {
  if (existing.includes(cardPrompt)) return existing;
  if (existing.trim() === "") return cardPrompt;
  return `${cardPrompt}\n\n${existing}`;
}
