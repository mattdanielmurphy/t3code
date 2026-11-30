/**
 * True when at most one provider appears across the listed threads' provider stacks, so a
 * per-row provider icon tells the reader nothing. Mixed providers keep their icons.
 */
export function providerIconIsRedundant(stacks: ReadonlyArray<ReadonlyArray<string>>): boolean {
  const seen = new Set<string>();
  for (const stack of stacks) for (const instanceId of stack) seen.add(instanceId);
  return seen.size <= 1;
}
