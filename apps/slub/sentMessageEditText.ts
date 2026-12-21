import { diffArrays } from "diff";

const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });

function sentences(text: string) {
  return Array.from(sentenceSegmenter.segment(text), ({ segment }) => segment);
}

function trimSharedWords(before: string, after: string) {
  const words = (text: string) => text.match(/\s+|[\p{L}\p{M}\p{N}]+|[^\s]/gu) ?? [];
  const old = words(before);
  const next = words(after);
  const commonLength = Math.min(old.length, next.length);
  let first = 0;
  while (first < commonLength && old[first] === next[first]) first++;
  let last = 0;
  while (last < commonLength - first && old.at(-last - 1) === next.at(-last - 1)) last++;
  return {
    lead: old.slice(0, first).join(""),
    tail: old.slice(old.length - last).join(""),
    removed: old.slice(first, old.length - last).join(""),
    added: next.slice(first, next.length - last).join(""),
  };
}

function excerpt(text: string, end: boolean) {
  const snippet = text.trim();
  if (snippet.length <= 240) return snippet;
  return end ? `…${snippet.slice(-240)}` : `${snippet.slice(0, 240)}…`;
}

export function sentMessageEditText(before: string, after: string) {
  const original = sentences(before);
  const revised = sentences(after);
  const changes = diffArrays(original, revised, { maxEditLength: 256 }) ?? [
    { removed: true, added: false, count: original.length, value: original },
    { removed: false, added: true, count: revised.length, value: revised },
  ];
  const sections: string[] = [];
  let index = 0;
  for (let part = 0; part < changes.length; part++) {
    const change = changes[part]!;
    if (!change.added && !change.removed) {
      index += change.count;
      continue;
    }
    const start = index;
    let removed = "";
    let added = "";
    for (; part < changes.length; part++) {
      const current = changes[part]!;
      if (current.added) added += current.value.join("");
      else if (current.removed) {
        removed += current.value.join("");
        index += current.count;
      } else break;
    }
    part--;
    const changeText = trimSharedWords(removed, added);
    const preceding = excerpt((original[start - 1] ?? "") + changeText.lead, true);
    const following = excerpt(changeText.tail + (original[index] ?? ""), false);
    const removal =
      changeText.removed.length > 480
        ? `${changeText.added ? "Replace" : "Delete"} the passage starting with ${JSON.stringify(changeText.removed.slice(0, 160))} and ending with ${JSON.stringify(changeText.removed.slice(-160))}.`
        : changeText.removed
          ? `Replace: ${JSON.stringify(changeText.removed)}`
          : "";
    sections.push(
      [
        start > 1 ? "…" : "",
        preceding ? `Context before: ${preceding}` : "",
        removal,
        changeText.added
          ? `${changeText.removed ? "With" : "Insert"}: ${JSON.stringify(changeText.added)}`
          : changeText.removed.length <= 480
            ? "Delete the quoted text."
            : "",
        following ? `Context after: ${following}` : "",
        index + 1 < original.length ? "…" : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return `Correction to my earlier message. Use these edits in order:\n\n${sections.join("\n\n…\n\n")}`;
}
