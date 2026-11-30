/** The provider most rows run on alone; its icon tells the reader nothing, so only exceptions show one. */
export function usualProvider(stacks: ReadonlyArray<ReadonlyArray<string>>): string | null {
  const counts = new Map<string, number>();
  for (const stack of stacks) {
    const only = stack.length === 1 ? stack[0] : undefined;
    if (only !== undefined) counts.set(only, (counts.get(only) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [instanceId, count] of counts) {
    if (count > bestCount) [best, bestCount] = [instanceId, count];
  }
  return best;
}

export function providerIconIsRedundant(
  stack: ReadonlyArray<string>,
  usual: string | null,
): boolean {
  return usual !== null && stack.length === 1 && stack[0] === usual;
}
