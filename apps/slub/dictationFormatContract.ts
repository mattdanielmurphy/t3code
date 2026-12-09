const productNames = new Map([
  ["slubcode", "Slub Code"],
  ["slubkeyboard", "Slub Keyboard"],
  ["slubchat", "Slub Chat"],
  ["slubminders", "Slubminders"],
  ["muzak", "Muzak"],
]);

const latinAbbreviations = new Map([
  ["etcetera", "etc."],
  ["id est", "i.e."],
  ["exempli gratia", "e.g."],
  ["et alii", "et al."],
  ["et aliae", "et al."],
  ["et alia", "et al."],
]);

const literal =
  /`[^`\r\n]*`|"[^"\r\n]*"|(?<![\p{L}\p{N}])'[^'\r\n]*'(?![\p{L}\p{N}])|“[^”\r\n]*”|‘[^’\r\n]*’/gu;
const term =
  /(?<![\p{L}\p{M}\p{N}_./@#&=%+:'’-])(?:slub[ \t-]?(?:keyboard|code|chat|minders)|muzak|et[ \t]*cetera|id[ \t]+est|exempli[ \t]+gratia|et[ \t]+ali(?:i|ae|a))(?![\p{L}\p{M}\p{N}_/@#&=%+-]|\.[\p{L}\p{N}])/giu;

function formatSpan(span: string, abbreviateLatin: boolean): string {
  return span.replace(term, (heard: string, at: number) => {
    const key = heard.toLowerCase().replace(/[ \t]+/g, " ");
    const name = productNames.get(key.replace(/[ -]/g, ""));
    if (name) return name;
    const abbreviation = abbreviateLatin
      ? latinAbbreviations.get(key === "et cetera" ? "etcetera" : key)
      : undefined;
    if (!abbreviation) return heard;
    const formatted = /^[A-Z]/.test(heard)
      ? abbreviation[0]!.toUpperCase() + abbreviation.slice(1)
      : abbreviation;
    return span[at + heard.length] === "." ? formatted.slice(0, -1) : formatted;
  });
}

export function formatSlubDictation(transcript: string, locale: string): string {
  const abbreviateLatin = /^(?:en(?:[-_]|$)|auto$)/i.test(locale);
  let formatted = "";
  let start = 0;
  for (const match of transcript.matchAll(literal)) {
    formatted += formatSpan(transcript.slice(start, match.index), abbreviateLatin) + match[0];
    start = match.index + match[0].length;
  }
  return formatted + formatSpan(transcript.slice(start), abbreviateLatin);
}
