import { rules } from "./keyboardRules";

// Recognizers title-case the first word of each recording. Only undo that for
// familiar prose; spelling, acronyms and unknown names belong to the speaker.
const ordinary = new Set([
  ...rules.noCommaAfter,
  ...rules.clauseStarts,
  ...rules.protectedWords.split(" "),
  ...rules.intent.split(" "),
  ...(
    "add ask bring build change check come doing edit example finish fix give help insert " +
    "look move open read run show start take write blue brown quick small test testing " +
    "code editing typing written using making working everything another sentence " +
    "about after again all also any as at back because before being between by " +
    "continue continuing dictation do even every first for from get go going good " +
    "has have hello here how in into just last leave let like little make me more much " +
    "new next now of old on one only other out over please right same say see " +
    "so some something still such tell text than then these this those through to today too " +
    "try use want way what when where which while who why with words work world"
  ).split(" "),
]);

function lowerInitial(text: string) {
  return text.replace(/^[A-Z][a-z]*(?:['’][a-z]+)?(?=$|[\s,;:!?)]|\.(?!\w))/u, (word) => {
    const lower = word.toLowerCase();
    return word !== "I" && !/^I['’]/.test(word) && ordinary.has(lower.replace("’", "'"))
      ? lower
      : word;
  });
}

function cleanProse(text: string) {
  return text
    .replace(/([a-z], +)([A-Z][a-z]+)(?=\s|$)/g, (_, prefix, word) => prefix + lowerInitial(word))
    .replace(/([a-z])[ \t]+([,!?;])(?=[ \t]|$)/g, "$1$2")
    .replace(/([a-z]),,[ \t]+(?=[a-z])/g, "$1, ")
    .replace(
      /\b([Tt]he|[Aa]n?|[Mm]y|[Yy]our|[Oo]ur|[Tt]heir|[Hh]is|[Ii]ts|[Tt]hen),[ \t]+(?!however\b|of course\b|for example\b|in fact\b|[a-z]+,)(?=[a-z]{2})/g,
      "$1 ",
    )
    .replace(/\b(enough|so [a-z]+),[ \t]+[Tt]hat\b/g, "$1 that");
}

// A quote or fence may start in the draft and end in a later preview. Track
// delimiter width so a single backtick cannot end a fenced code block.
function scan(text: string, clean?: (part: string, first: boolean, last: boolean) => string) {
  let closing = "";
  let cursor = 0;
  let result = "";
  for (const match of text.matchAll(/\\.|`+|["“”‘]|(?<![\p{L}\p{N}])['’]|['’](?![\p{L}\p{N}])/gu)) {
    const mark = match[0];
    if (mark.startsWith("\\")) continue;
    if (closing) {
      if (mark !== closing) continue;
      closing = "";
      if (clean) {
        result += text.slice(cursor, match.index + mark.length);
        cursor = match.index + mark.length;
      }
    } else if (mark !== "”" && mark !== "’") {
      if (mark === "'" && /[\p{L}\p{N}]/u.test(text.charAt(match.index - 1))) continue;
      closing = mark === "“" ? "”" : mark === "‘" ? "’" : mark;
      if (clean) {
        result += clean(text.slice(cursor, match.index), cursor === 0, false);
        cursor = match.index;
      }
    }
  }
  const rest = text.slice(cursor);
  return { text: result + (clean && !closing ? clean(rest, cursor === 0, true) : rest), closing };
}

export function continuedSpeech(left: string, speech: string) {
  if (scan(left).closing || /\w\(|=>|[ \t]=[ \t]|::|[{}]/.test(speech)) return speech;
  return continuesSentence(left) ? lowerInitial(speech) : speech;
}

function continuesSentence(left: string) {
  const prior = left.trimEnd().replace(/['"”’)\]}`]+$/u, "");
  return !/[\r\n][ \t]*$/.test(left) && /[\p{L}\p{N},;:-]$/u.test(prior);
}

export function formatInlineSpeech(left: string, transcript: string, right: string) {
  const literal = scan(left).closing;
  if (literal) return { text: transcript, literal };
  const continuation = continuesSentence(left);
  const { text } = scan(transcript, (part, first, last) => {
    if (/\w\(|=>|[ \t]=[ \t]|::|[{}]/.test(part)) return part;
    if (first) {
      part = part.replace(/^,[ \t]*(?=\p{L})/u, "");
      if (continuation) part = lowerInitial(part);
    }
    const cleaned = cleanProse(part);
    if (!last || /(?:[a-z]\.){2,}$|\b(?:etc|Mr|Mrs|Ms|Dr)\.$/i.test(cleaned)) return cleaned;
    if (/^[!?]/.test(right) && cleaned.endsWith(right.charAt(0)))
      return cleaned.replace(/(?<![!?])[!?]$/, "");
    if (/^[,.;:!?)]|^[ \t]*[a-z]/.test(right)) return cleaned.replace(/(?<![.,!?])[.,]$/, "");
    return cleaned;
  });
  return { text, literal };
}
