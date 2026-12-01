/**
 * The `prompt` for Groq and OpenRouter Whisper requests. Whisper copies the style of the text
 * before the audio, so a sample that spells swear words out stops it masking them ("f***").
 * Groq caps it at 224 tokens: https://console.groq.com/docs/speech-to-text
 */
const VERBATIM_SAMPLE =
  "Uncensored word-for-word transcript; swear words are written out in full, never masked. " +
  "Yeah, that's fucking ridiculous. Shit, I forgot the damn thing again. " +
  "What the hell, you asshole, that's bullshit.";

// Counts ASCII at two characters per token and everything else at one, so it never undershoots.
const TOKEN_BUDGET = 200;
const tokens = (text: string) =>
  [...text].reduce((total, character) => total + (character.charCodeAt(0) < 128 ? 0.5 : 1), 0);

/** `words` are the person's custom words and hints; the ones that do not fit are dropped. */
export function whisperVerbatimPrompt(words: readonly string[], language: string): string {
  // A prompt in another language than the audio can pull the transcript toward the prompt's.
  const sample = language === "en" || language === "auto" ? VERBATIM_SAMPLE : "";
  let remaining = TOKEN_BUDGET - tokens(sample);
  const fitting: string[] = [];
  for (const word of words) {
    const cost = tokens(`${word}, `);
    if (cost > remaining) continue;
    remaining -= cost;
    fitting.push(word);
  }
  const vocabulary = fitting.length > 0 ? `Names and terms: ${fitting.join(", ")}.` : "";
  return [vocabulary, sample].filter(Boolean).join(" ");
}
