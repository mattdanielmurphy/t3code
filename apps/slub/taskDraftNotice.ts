export interface DraftNotice {
  readonly actor: string | null;
  readonly undo: () => Promise<void>;
}
let notice: DraftNotice | null = null;
const listeners = new Set<() => void>();
export const draftNoticeSnapshot = () => notice;
export function subscribeDraftNotice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function showDraftNotice(next: DraftNotice) {
  notice = next;
  for (const listener of listeners) listener();
}
export function clearDraftNotice() {
  notice = null;
  for (const listener of listeners) listener();
}
