export interface DraftNotice {
  readonly actor: string | null;
  readonly undo: () => Promise<void>;
}
let notice: DraftNotice | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
export const draftNoticeSnapshot = () => notice;
export function subscribeDraftNotice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
// Agents can still restore a discarded draft for seven days, so the notice only needs a moment.
export function showDraftNotice(next: DraftNotice) {
  notice = next;
  clearTimeout(expiry);
  expiry = setTimeout(clearDraftNotice, 6_000);
  for (const listener of listeners) listener();
}
export function clearDraftNotice() {
  clearTimeout(expiry);
  notice = null;
  for (const listener of listeners) listener();
}
