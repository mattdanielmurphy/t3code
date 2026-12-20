// Quoted phrases and code are examples, not candidates for a nudge. An open
// quote protects the rest of the line while it is still being typed.
export function fillerOffsets(text: string): number[] {
  const offsets: number[] = [];
  const pattern =
    /"[^"\n]*(?:"|$)|“[^”\n]*(?:”|$)|(?<!\w)['‘].*?(?:['’](?!\w)|$)|`[^`\n]*(?:`|$)|\bI think\b/gimu;
  for (const match of text.matchAll(pattern)) {
    if (match[0].toLowerCase() === "i think") offsets.push(match.index);
  }
  return offsets;
}

export function fillerRemoval(text: string, from: number) {
  if (!fillerOffsets(text).includes(from)) return null;
  const end = from + "I think".length;
  const space = /^,?[ \t]+/.exec(text.slice(end))?.[0].length ?? 0;
  const trimLeft = !space && text[from - 1] === " " ? 1 : 0;
  return { start: from - trimLeft, end: end + space };
}
