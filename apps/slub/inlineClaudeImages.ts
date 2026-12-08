// Claude receives the shared composer projection, where the label and attachment ID
// are joined by the context ID. Filenames can be identical across several screenshots.
export function inlineClaudeImagePlacements(text: string): ReadonlyArray<{
  readonly id: string;
  readonly after: number;
}> {
  const envelope = text.lastIndexOf('<t3_context version="1">\n');
  const close = text.indexOf("\n</t3_context>", envelope);
  if (envelope < 0 || close < 0) return [];
  const attachments = new Map<string, string>();
  for (const record of text
    .slice(envelope, close)
    .matchAll(/^<context kind="image" id="([\w-]+)">\n([\s\S]*?)^<\/context>$/gm)) {
    const id = /(?:^|\n)attachmentId: ([^\s<>]+)\n$/.exec(record[2]!)?.[1];
    if (id !== undefined) attachments.set(record[1]!, id);
  }

  const placed = new Set<string>();
  const placements: Array<{ id: string; after: number }> = [];
  for (const marker of text.slice(0, envelope).matchAll(/\[Image: [^\]\r\n]*; ref=([\w-]+)\]/g)) {
    const id = attachments.get(marker[1]!);
    if (id === undefined || placed.has(id)) continue;
    placed.add(id);
    placements.push({ id, after: marker.index + marker[0].length });
  }
  return placements;
}
