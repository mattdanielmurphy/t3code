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

// Track 20 ms windows, not audio. A quiet or stationary noise-only section is
// different from a spoken sign-off, even when the recognizer returns the same words.
export class DictationEvidence {
  private sum = 0;
  private count = 0;
  private peak = 0;
  private low = Infinity;
  private quiet = 0;
  private windows = 0;
  private preview = "";

  heard(text: string) {
    this.preview = text;
  }

  feed(pcm: Float32Array) {
    let energy = 0;
    for (let i = 0; i < pcm.length; i++) {
      const sample = pcm[i]!;
      energy += sample * sample;
      this.sum += sample * sample;
      if (++this.count !== 320) continue;
      const rms = Math.sqrt(this.sum / this.count);
      this.low = Math.min(this.low, rms);
      this.peak = Math.max(this.peak, rms);
      this.quiet = rms < 0.003 ? this.quiet + 1 : 0;
      if (!this.quiet) this.preview = "";
      this.windows++;
      this.sum = this.count = 0;
    }
    return energy / pcm.length;
  }

  clean(raw: string, independentPreview = this.preview) {
    const text = raw.trim();
    const tail = /(?:^|[.!?,] +)thank you[.!]?$/iu.exec(text);
    if (!tail || this.windows === 0 || this.sum > 0.000009 * this.count) return text;
    if (tail.index === 0) {
      const stationary = this.windows >= 12 && this.peak < 0.018 && this.peak < 1.45 * this.low;
      return this.peak < 0.0002 || stationary ? "" : text;
    }
    // Remove a boundary insertion only with independent, aligned recognition
    // of the preceding speech AND a measured pause. Never edit the interior.
    if (this.quiet < 15 || !independentPreview) return text;
    const before = text.slice(0, tail.index + 1);
    const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const context = words(before).slice(-6);
    if (context.length < 4 || /\b(?:say|spell|write|quote|phrase|called|named)\b/i.test(before))
      return text;
    return words(independentPreview).slice(-context.length).join(" ") === context.join(" ")
      ? before
      : text;
  }
}

// Providers send snapshots, not deltas. An interim can repeat the committed suffix.
export function dictationSnapshot(committed: string, tentative: string) {
  const final = committed.trim();
  const next = tentative.trim();
  if (final && next.startsWith(final + " ")) return next;
  if (next && (next === final || final.endsWith(" " + next))) return final;
  return [final, next].filter(Boolean).join(" ");
}
