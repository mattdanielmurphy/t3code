let confirmNewThread: (() => Promise<boolean> | undefined) | undefined;

/** Undefined keeps the normal synchronous start path when no decision is needed. */
export function beforeNewThread() {
  return confirmNewThread?.();
}

export function onBeforeNewThread(listener: () => Promise<boolean> | undefined) {
  confirmNewThread = listener;
  return () => {
    if (confirmNewThread === listener) confirmNewThread = undefined;
  };
}
