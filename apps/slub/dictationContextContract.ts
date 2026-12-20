import type {
  OrchestrationV2ProjectedTurnItem,
  SpeechCustomWords,
  SpeechStreamText,
} from "@t3tools/contracts";
import { formatSlubDictation } from "./dictationFormatContract";

/** Local to a single recording. Never part of SpeechTranscriptionOptions or saved audio. */
export type CorrectDictation = (text: string) => string;
export type PrepareDictation = (focus?: readonly string[]) => CorrectDictation;

type Context = {
  readonly threadId: string;
  readonly rows: readonly Pick<
    OrchestrationV2ProjectedTurnItem,
    "visibility" | "sourceThreadId" | "item"
  >[];
  readonly focus?: readonly string[] | undefined;
  readonly title?: string | null | undefined;
  readonly project?: string | null | undefined;
  readonly vocabulary?: SpeechCustomWords | undefined;
};

const sensitive =
  /(?:https?:|www\.|@|[=_]|[\dA-Za-z]{24}|password|secret|token|api[ -]?key|bearer|credential|private key|passphrase|one.time code|recovery (?:code|phrase)|seed phrase)/i;
const negation = /\b(?:no|not|never|without|neither|nor|none|cannot|don['’]t|isn['’]t)\b/i;
const word = "[A-Za-z]{2,20}";
const name = "[A-Z][a-zA-Z]{1,19}";
const stop =
  /^(?:A|An|The|Choose|Select|Use|Try|Open|Click|Tap|Press|Find|Search|In|On|At|Near|From|For|To|Is|It|If|When|You|Your|My|This|That|And|Or|But|Not|No|Never|Without|Instead|Please|Do|Don|Can|I|We|With|Now|Then|Yes|Go)$/i;
const termPattern = new RegExp(
  "\\b(" + name + ")(?:[ \\t]+(?:(?:&|and)[ \\t]+)?" + name + ")?\\b",
  "g",
);
const key = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s*&\s*/g, " and ")
    .replace(/[ \t]+/g, " ");
const identity: CorrectDictation = (text) => text;

// Keep only display names, pairs and distinctive spellings. Prose is untrusted data,
// never a prompt. A cap on both source text and distinct terms bounds recording startup.
function vocabularyFor(input: Context) {
  const exact = new Map<string, string>();
  const pairs = new Map<string, string[]>();
  const places = new Map<string, string[]>();
  function add(label: string, aliases: readonly string[] = []) {
    if (exact.size >= 96 || label.length > 64 || sensitive.test(label) || negation.test(label))
      return;
    if (!/^[A-Za-z]+(?: (?:& |and )?[A-Za-z]+){0,3}$/.test(label)) return;
    const parts = key(label).split(" ");
    if (parts.some((part) => part !== "and" && stop.test(part))) return;
    const normalized = key(label);
    if (!exact.has(normalized)) {
      exact.set(normalized, label);
      if (/[a-z][A-Z]/.test(label)) {
        const spaced = key(label.replace(/([a-z])([A-Z])/g, "$1 $2"));
        if (!exact.has(spaced)) exact.set(spaced, label);
      }
      const [left, middle, right] = parts;
      if (parts.length === 3 && middle === "and" && label.includes("&") && right) {
        pairs.set(right, [...(pairs.get(right) ?? []), label]);
      } else if (parts.length === 2 && left && middle && left.length >= 4 && middle.length >= 7) {
        places.set(middle, [...(places.get(middle) ?? []), label]);
      }
    }
    for (const alias of aliases) {
      if (exact.size >= 96) break;
      if (!/^[a-z]+(?: [a-z]+){0,3}$/i.test(alias) || sensitive.test(alias) || negation.test(alias))
        continue;
      if (!exact.has(key(alias))) exact.set(key(alias), label);
    }
  }
  function collect(text: string) {
    for (const line of text
      .slice(0, 2048)
      .replace(/```[\s\S]*?(?:```|$)/g, "")
      .split(/\r?\n/)) {
      if (sensitive.test(line)) continue;
      const prose = line.replace(/`[^`]*(`|$)|(?:^|\s)\S*[\\/]\S*/g, ". ").replace(/[*~]/g, "");
      const pattern = new RegExp(termPattern);
      for (let match; (match = pattern.exec(prose));) {
        const first = match[1]!;
        pattern.lastIndex = match.index + first.length;
        if (stop.test(first)) continue;
        if (
          match[0] !== first ||
          /[a-z][A-Z]/.test(first) ||
          (first.length >= 5 &&
            /[a-z] $/.test(prose.slice(Math.max(0, match.index - 2), match.index)))
        )
          add(match[0]);
        if (exact.size >= 64) return;
      }
    }
  }
  // Reserve space for the latest assistant turn even with a long quote.
  for (const excerpt of input.focus?.slice(0, 5) ?? []) {
    collect(excerpt.slice(0, 512));
    if (exact.size >= 16) break;
  }
  const messages: string[] = [];
  let latest = false;
  for (const row of input.rows.slice(-80).reverse()) {
    if (row.visibility !== "local" || row.sourceThreadId !== input.threadId) continue;
    const item = row.item;
    if (item.type === "assistant_message" && item.text.slice(0, 2048).trim()) {
      if (!latest) {
        collect(item.text);
        latest = true;
      } else messages.push(item.text);
    } else if (
      item.type === "user_message" &&
      item.createdBy === "user" &&
      !item.senderThreadId &&
      !item.scheduledTaskId
    ) {
      messages.push(item.text);
      if (item.freshContext) break;
    }
    if (messages.length >= 10) break;
  }
  for (const text of messages) collect(text);
  if (input.title) collect(input.title);
  if (input.project) add(input.project);
  for (const { term, aliases } of input.vocabulary ?? []) add(term, aliases);
  return { exact, pairs, places };
}

// Only compare a resegmented possessive against a named pair when the other side of
// an explicit contrast independently supplies its last word. Never substitute the first
// alternative or consume the contrast itself.
const sounds = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^b-df-hj-np-tv-z]/g, "")
    .replace(/p/g, "b")
    .replace(/t/g, "d")
    .replace(/z/g, "s")
    .replace(/(.)\1+/g, "$1");
const contrast = new RegExp(
  "\\b(" +
    word +
    ") (?:and|&) (" +
    word +
    ")(,? (?:but not|and not|not|instead of|rather than) )(" +
    word +
    "['’]s " +
    word +
    ")(?=$|[.,!?])",
  "gi",
);
const protectedText =
  /`[^`]*($|`)|"[^"]*($|")|“[^”]*($|”)|‘[^’]*($|’)|(?:^|\s)'[^'\n]+'(?=$|[.,!?\s])|(?:^|\s)\S*(?:[@/\\_:=#]|\.[a-zA-Z])\S*/g;
const explicit =
  /\b(?:literal(?:ly)?|verbatim|spell(?:ed|ing)?|quote|unquote|correction|correct that|scratch that|i (?:said|mean|meant)|actually|called|named|pronounced|as in|no,|the name is)\b/i;

export function prepareDictation(input: Context): CorrectDictation {
  const { exact, places, pairs } = vocabularyFor(input);
  if (!exact.size) return identity;
  function correct(span: string) {
    const paired = span.replace(
      contrast,
      (original, other: string, shared: string, bridge: string, heard: string) => {
        if (
          negation.test(heard) ||
          stop.test(other) ||
          stop.test(shared) ||
          stop.test(heard.split(" ")[1]!)
        )
          return original;
        const signature = sounds(heard);
        const matches = pairs
          .get(key(shared))
          ?.filter(
            (label) =>
              signature.length >= 6 &&
              sounds(key(label).replace(" and ", " n ")) === signature &&
              key(label) !== key(other + " and " + shared),
          );
        if (matches?.length !== 1) return original;
        const sibling =
          other[0]!.toUpperCase() + other.slice(1) + " & " + matches[0]!.split(" & ")[1];
        return sibling + bridge + matches[0];
      },
    );
    // Longest exact spelling first. A near match needs an identical, distinctive
    // second word, a single plausible initial sound change and no other candidate.
    const normalized = key(paired);
    const words = [...paired.matchAll(/[a-zA-Z]+|&/g)];
    let result = "";
    let cursor = 0;
    for (let i = 0; i < words.length; i++) {
      const start = words[i]!.index;
      if (/[\p{L}\p{N}_'’-]/u.test(paired[start - 1] ?? "")) continue;
      for (let count = Math.min(4, words.length - i); count > 0; count--) {
        const last = words[i + count - 1]!;
        const end = last.index + last[0].length;
        if (/[\p{L}\p{N}_'’-]/u.test(paired[end] ?? "")) continue;
        const heard = paired.slice(start, end);
        if (heard.length > 64 || /[^A-Za-z& \t]/.test(heard)) continue;
        let replacement = exact.get(key(heard));
        if (
          !replacement &&
          count === 2 &&
          !negation.test(paired.slice(Math.max(0, start - 14), start))
        ) {
          const candidates = places.get(key(last[0]));
          const label = candidates?.length === 1 ? candidates[0] : undefined;
          if (
            label &&
            /^(?:pf|fp|bp|pb|td|dt|kg|gk)$/.test(key(heard[0]! + label[0]!)) &&
            key(heard.slice(1)) === key(label.slice(1)) &&
            !normalized.includes(key(label))
          )
            replacement = label;
        }
        if (!replacement) continue;
        result += paired.slice(cursor, start) + replacement;
        cursor = end;
        i += count - 1;
        break;
      }
    }
    return result + paired.slice(cursor);
  }
  return (text) => {
    if (explicit.test(text)) return text;
    let cursor = 0;
    let result = "";
    for (const match of text.matchAll(protectedText)) {
      result += correct(text.slice(cursor, match.index)) + match[0];
      cursor = match.index + match[0].length;
    }
    return result + correct(text.slice(cursor));
  };
}

/** Recognizers may split a phrase between stable words and the live hypothesis.
 * Only the display copy changes. If a correction spans the boundary, keep the
 * changed part tentative until the recognizer commits it. */
export function correctPreview(
  preview: SpeechStreamText,
  correct: CorrectDictation,
): SpeechStreamText {
  const { committed, tentative } = preview;
  const join =
    committed && tentative && !/\s$/.test(committed) && !/^\s/.test(tentative) ? " " : "";
  const text = committed + join + tentative;
  const updated = formatSlubDictation(correct(text), "en");
  if (text === updated) return preview;
  if (!committed) return { committed, tentative: updated };
  if (!tentative) return { committed: updated, tentative };
  const stable = formatSlubDictation(correct(committed), "en").trimEnd();
  if (stable && updated.startsWith(stable + " ")) {
    return { committed: stable, tentative: updated.slice(stable.length) };
  }
  const words = [...updated.matchAll(/\S+/g)];
  const split = words[[...committed.matchAll(/\S+/g)].length];
  if (split && split[0] === tentative.trimStart().split(/\s+/, 1)[0]) {
    return {
      committed: updated.slice(0, split.index).trimEnd(),
      tentative: " " + updated.slice(split.index),
    };
  }
  return { committed: "", tentative: updated };
}
