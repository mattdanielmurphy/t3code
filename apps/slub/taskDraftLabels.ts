const labels = new Map<string, string>();
const listeners = new Set<() => void>();
export const draftCopyDevice = (id: string) => labels.get(id) ?? null;
export function setDraftCopyDevice(id: string, device: string | null) {
  if (draftCopyDevice(id) === device) return;
  if (device === null) labels.delete(id);
  else labels.set(id, device);
  for (const listener of listeners) listener();
}
export function subscribeDraftCopyDevice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
