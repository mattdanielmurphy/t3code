import { withoutSpeechFillers } from "../../../slub/sharedCorrections.ts";

export function removeSpeechFillerWords(
  text: string,
  language?: string,
  correctionCue?: string,
): string {
  return withoutSpeechFillers(text, language ?? "auto", correctionCue, "", false)
    .replace(/[^\S\r\n]{2,}/g, " ")
    .replace(/[^\S\r\n]*([\r\n])[^\S\r\n]*/g, "$1")
    .trim();
}
