const SURROUND_CLOSE: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "'": "'",
  '"': '"',
  "“": "”",
  "`": "`",
  "<": ">",
  "«": "»",
  "*": "*",
  _: "_",
  "~": "~",
};

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * The closing delimiter for wrapping a selection when `char` is typed over it, or null to let the
 * typed character replace the selection. `before` and `after` are the characters next to it.
 */
export function surroundCloserFor(char: string, before: string, after: string): string | null {
  const closer = SURROUND_CLOSE[char];
  if (!closer) return null;
  // Over part of a word an apostrophe is a contraction ("don't"), not a quote.
  if (char === "'" && (WORD_CHAR.test(before) || WORD_CHAR.test(after))) return null;
  return closer;
}
