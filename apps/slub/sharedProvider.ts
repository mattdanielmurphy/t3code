/** Only single-provider threads can hide their icon. Map order breaks ties by first appearance. */
export function threadsWithUsualProvider<T>(
  threads: readonly T[],
  resolveStack: (thread: T) => readonly string[],
): ReadonlySet<T> {
  const groups = new Map<string, Set<T>>();
  for (const thread of threads) {
    const stack = resolveStack(thread);
    const only = stack.length === 1 ? stack[0] : undefined;
    if (only === undefined) continue;
    const group = groups.get(only);
    if (group) group.add(thread);
    else groups.set(only, new Set([thread]));
  }
  let largest = new Set<T>();
  for (const group of groups.values()) {
    if (group.size > largest.size) largest = group;
  }
  return largest;
}
