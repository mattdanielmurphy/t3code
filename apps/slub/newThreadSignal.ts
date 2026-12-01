const listeners = new Set<() => void>();

/** Called by the one shared new-thread handler, so every way to start a thread is seen. */
export function announceNewThread() {
  for (const listener of listeners) listener();
}

export function onNewThread(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
