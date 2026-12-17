import { continuations, vocabulary } from "./predictionTable";

// A small cold-start vocabulary. The longest matching sequence wins, even when
// it starts in the middle of a previous prompt or ends in a partial word.
const starters = [
  "Can you take a look at this?",
  "Can you please check if this works?",
  "Could you please take a look at this?",
  "Can you explain how this works?",
  "Can you help me figure out why this is happening?",
  "Can you make sure this works on iOS too?",
  "Can you show me what that looks like?",
  "Can you tell me what happened?",
  "Can you check if this is still happening?",
  "Can you give me an example?",
  "Can you look into this for me?",
  "Can you change this so that",
  "Can you walk me through it?",
  "Can you try that again?",
  "Can you find out what's going on?",
  "Can you see what I mean?",
  "Can you add a test for this?",
  "Could you do that for me?",
  "Would you mind taking a look at this?",
  "Do you know why this is happening?",
  "Do you think this is a good idea?",
  "Does that make sense?",
  "Can you fix this for me?",
  "Can we make this easier to use?",
  "Can we do the same thing on mobile?",
  "Please make sure it works on both desktop and mobile.",
  "Please let me know when it's done.",
  "Please add a regression test for this.",
  "Please go ahead and make the changes.",
  "Please run the tests and let me know how it goes.",
  "Please take a look at the latest changes.",
  "Please check whether this is still an issue.",
  "I want to be able to do this on my phone.",
  "I would like to see how this works.",
  "I don't think that's what I meant.",
  "I don't understand why this is happening.",
  "I was wondering if you could help me with this.",
  "I'm not sure what you mean by that.",
  "I'm trying to figure out how this works.",
  "I think we should do this differently.",
  "I need you to look into this.",
  "I need some help with this.",
  "I have a question about",
  "I was thinking about this.",
  "I just wanted to make sure",
  "I want this to work on iOS too.",
  "I don't want to have to",
  "Is there anything else I need to do?",
  "How long would it take to do this?",
  "How can we make this work?",
  "How do you feel about that?",
  "What are the next steps?",
  "What do you mean by that?",
  "What is the best way to do this?",
  "What would be the best way to do this?",
  "I'd like to know what you think.",
  "It looks like it's working now.",
  "It's still not working for me.",
  "That sounds good to me.",
  "That makes sense to me.",
  "Thanks for looking into this.",
  "Let me know if you need anything else.",
  "Let me know what you think.",
  "Let me know if you have any questions.",
  "Let me know when you're done.",
  "Thank you so much for your help.",
  "I'll get back to you on that.",
  "I'm looking forward to it.",
  "That would be great.",
  "That works for me.",
  "What do you think about this?",
  "What's the difference between the two?",
  "What would you recommend?",
  "What happens if I do this?",
  "How do I get this working?",
  "How does this work on mobile?",
  "Is there a way to do this automatically?",
  "Is it possible to do that?",
  "Why is this happening?",
  "When you're done with that",
  "as soon as possible",
  "at the same time",
  "in the meantime",
  "in the first place",
  "on my iPhone",
  "on the other hand",
  "on desktop and iOS",
  "the same way as before",
  "the rest of the app",
  "the latest version",
  "the current thread",
  "the next time I open the app",
  "without having to do it manually",
  "and let me know when you're done.",
  "and make sure everything still works.",
  "and see if that fixes it.",
  "and tell me what you find.",
].join("\n");

type Entry =
  | {
      readonly message: {
        readonly role: string;
        readonly text: string;
        readonly createdBy?: string;
        readonly senderThreadId?: string;
        readonly scheduledTaskId?: string;
      };
    }
  | { readonly id: string };

// Only already-visible human prompts from this thread. Never retain an index
// across composers, learn from an unsent draft, or ask a provider as keys arrive.
export function predictionHistory(entries: readonly Entry[]) {
  let history = "";
  for (
    let i = entries.length - 1;
    i >= Math.max(0, entries.length - 100) && history.length < 6000;
    i--
  ) {
    const entry = entries[i];
    if (!entry || !("message" in entry)) continue;
    const message = entry.message;
    if (
      message.role !== "user" ||
      (message.createdBy && message.createdBy !== "user") ||
      message.senderThreadId ||
      message.scheduledTaskId
    )
      continue;
    history += message.text.slice(0, 1200) + "\n";
  }
  return history;
}

const collocations = [
  "as long as",
  "according to",
  "as well as",
  "be able to",
  "a little bit",
  "a lot of",
  "as soon as possible",
  "in order to",
  "in the middle of",
  "at the end of",
  "at the same time",
  "on top of",
  "one of the",
  "a couple of",
  "the other day",
  "the difference between",
  "in front of",
  "in addition to",
  "for some reason",
  "for example",
  "get rid of",
  "take a look at",
  "let me know",
  "make sure",
  "what I mean",
  "look forward to",
  "looking forward to",
  "looking for",
  "used to",
  "going to",
  "have to",
  "want to",
  "would like to",
  "need to",
  "supposed to",
  "figure out",
  "find out",
  "seems like",
  "looks like",
  "sounds like",
  "rather than",
  "instead of",
  "compared to",
  "in terms of",
  "a new thread",
  "a new message",
  "the same thing",
  "the same way",
  "the latest version",
  "the previous version",
  "the current thread",
  "the other side",
  "the first time",
  "every time",
  "on my phone",
  "on the screen",
  "send a message",
  "run the tests",
  "pull request",
  "keyboard shortcut",
  "the default settings",
  "the problem is",
  "not sure",
  "I don't",
  "I think",
  "I would",
  "you can",
  "you should",
  "we should",
  "would have",
  "should have",
  "could have",
  "should be",
  "would be",
  "could be",
  "should have been",
  "would have been",
  "could have been",
  "there is",
  "there are",
  "it would be",
  "it should be",
  "that would be",
  "do you think",
  "do you know",
  "are you sure",
  "what about",
  "I have no idea",
  "I was wondering",
  "can you please",
];

const ranked = new Map<string, string[]>();
const known = new Set<string>();
const next = new Map<string, string>();
const domain =
  "Slub iPhone iPad iOS macOS Mac autocomplete completion completions composer screenshot screenshots settings keyboard shortcut shortcuts sidebar thread threads message messages notification notifications prediction predictions predictive suggestion suggestions regression automatically simulator deployment repository";
const common = new Set(vocabulary.split(" ", 1000));
const technical = domain.split(" ");
for (const word of (domain + " " + vocabulary).split(" ")) {
  const lower = word.toLowerCase();
  if (known.has(lower)) continue;
  known.add(lower);
  const key = lower.slice(0, 2);
  const bucket = ranked.get(key) ?? [];
  bucket.push(word);
  ranked.set(key, bucket);
}
for (const row of continuations.split("\n")) {
  const pos = row.indexOf(":");
  next.set(row.slice(0, pos), row.slice(pos + 1));
}

const fold = (text: string) => text.toLowerCase().replaceAll("’", "'");
const phrases = fold(starters);
const byFirst = new Map<string, string[]>();
for (const phrase of collocations) {
  const first = fold(phrase.split(" ")[0]!);
  const bucket = byFirst.get(first) ?? [];
  bucket.push(phrase);
  byFirst.set(first, bucket);
}
const negatives = new Set([
  "aren",
  "isn",
  "wasn",
  "weren",
  "doesn",
  "didn",
  "haven",
  "hasn",
  "hadn",
  "couldn",
  "shouldn",
  "wouldn",
  "mustn",
  "mightn",
  "needn",
  "shan",
]);

function contraction(word: string, previous?: string) {
  if (word === "don" && /^(?:i|you|we|they|just|really|please)$/i.test(previous ?? "")) return "'t";
  const stem = word.endsWith("'") ? word.slice(0, -1) : word;
  if (negatives.has(stem) || /^(?:can|don|won|ain)'$/.test(word))
    return word.endsWith("'") ? "t" : "'t";
  if (/^(?:you|we|they)'r$/.test(word)) return "e";
  if (/^(?:i|you|we|they|could|would|should|might|must)'v$/.test(word)) return "e";
  if (/^(?:i|you|he|she|it|we|they|that|there)'l$/.test(word)) return "l";
  if (
    /^(?:i|you|he|she|it|we|they|that|there|what|who|let|could|should|would|might|must)'$/.test(
      word,
    )
  ) {
    if (word === "i'") return "m";
    if (/^(?:you|we|they)'$/.test(word)) return "re";
    if (/^(?:could|should|would|might|must)'$/.test(word)) return "ve";
    return "s";
  }
  return null;
}

function proseTail(line: string) {
  if (/^\s*[/#>$]/.test(line) || /[`@#/\\]\S*$/.test(line)) return null;
  const tail = /(?:^|[\s(,;:!?"])([\p{L}’' ]+)$/u.exec(line)?.[1]?.trimStart();
  if (!tail || !/\p{L}['’]? ?$/u.test(tail)) return null;
  return tail.split(" ").slice(-7);
}

// Read the same evidence on Enter even after Escape, paste, or a delayed native echo.
// A plausible next word is never evidence that a complete word was cut short.
export function unfinishedCompletion(value: string) {
  const text = value.trim();
  if (text.startsWith("/") || text.includes("```")) return false;
  const parts = proseTail(text.slice(-200));
  const raw = parts?.at(-1);
  if (!raw || !parts) return false;
  const word = fold(raw);
  if (contraction(word, parts.at(-2))) return true;
  if (raw !== word || parts.length < 2 || common.has(word)) return false;
  if (parts.length >= 3 && word.length >= 2 && word.length <= 3) {
    const rest = phraseSuffix(parts, "");
    return !!rest && /^\p{L}+ /u.test(rest);
  }
  if (known.has(word) || word.length < 4) return false;
  const completion = wordCandidate(word, parts);
  return !!completion && completion.length >= word.length + 2 && completion.startsWith(word);
}

function wordCandidate(word: string, parts: string[]) {
  const previous = fold(parts.at(-2) ?? "");
  const pair = fold(parts.at(-3) ?? "") + " " + previous;
  for (const context of [pair, previous]) {
    const row = next.get(context);
    if (!row) continue;
    const [confidence, ...words] = row.split(" ");
    const candidate = words.find((w) => w.startsWith(word));
    if (!candidate) continue;
    if (!word && Number(confidence) < (context === pair ? 26 : 40)) return null;
    if (word.length === 1 && candidate !== words[0]) return null;
    return candidate === "i" || candidate.startsWith("i'") ? "I" + candidate.slice(1) : candidate;
  }
  if (word.length < 2) return null;
  const bucket = ranked.get(word.slice(0, 2));
  return bucket?.find(
    (candidate) =>
      candidate.length > word.length &&
      candidate.toLowerCase().startsWith(word) &&
      (word.length >= 4 ||
        (technical.includes(candidate) ? word.length >= 3 : common.has(candidate))),
  );
}

function phraseSuffix(parts: string[], history: string) {
  const source = history ? history + "\n" + starters : starters;
  const folded = history ? fold(history) + "\n" + phrases : phrases;
  for (let i = 0; i < parts.length; i++) {
    const prefix = fold(parts.slice(i).join(" "));
    if (prefix.length < 3) break;
    const count = parts.length - i;
    let at = -1;
    while ((at = folded.indexOf(prefix, at + 1)) !== -1) {
      if (at > 0 && !/\s/.test(source[at - 1]!)) continue;
      const fromHistory = at < history.length;
      const start = at === 0 || source[at - 1] === "\n";
      if (!fromHistory && (!start || (i > 0 && count < 4))) continue;
      const rest = source.slice(at + prefix.length, at + prefix.length + 80);
      const suffix = rest.match(/^(?: ?[\p{L}’'-]{1,22}(?=[ .?!,;:\n]|$)){1,8}[.?!]?/u)?.[0];
      if (!suffix || /[:/]/.test(rest[suffix.length] ?? "")) continue;
      if (count === 1) {
        if (!fromHistory || !/^\p{L}/u.test(suffix)) continue;
        return suffix.split(/[ .?!]/)[0];
      }
      const words = prefix.trimEnd().split(" ").length;
      if (words < 2) continue;
      if (
        !fromHistory &&
        (words < 3 || (words === 3 && (!parts.at(-1) || !/^\p{L}/u.test(suffix))))
      ) {
        const short = suffix.match(/^ ?[\p{L}’'-]+/u)?.[0];
        if (!short) continue;
        return short;
      }
      return suffix;
    }
  }
  return null;
}

export function inlinePrediction(value: string, history = ""): string | null {
  const line = value.slice(-200).split("\n").at(-1) ?? "";
  const parts = proseTail(line);
  if (!parts) return null;
  const word = fold(parts.at(-1) ?? "");
  const ending = contraction(word, parts.at(-2));
  if (ending) return ending;
  if (line.length < 2 || (parts.length === 1 && common.has(word))) return null;
  const matched = phraseSuffix(parts, history);
  if (matched) return matched;
  for (let n = Math.min(parts.length, 4); n >= 2; n--) {
    const first = fold(parts.at(-n)!);
    const choices = byFirst.get(first);
    if (!choices || (n === 2 && !word && (first.length < 4 || choices.length > 1))) continue;
    const prefix = fold(parts.slice(-n).join(" "));
    const matches = choices.filter((phrase) => fold(phrase).startsWith(prefix));
    if (matches.length !== 1) continue;
    const suffix = matches[0]!.slice(prefix.length);
    if (suffix && (!common.has(word) || suffix.startsWith(" "))) return suffix;
  }
  if (
    word &&
    (common.has(word) ||
      (word.length >= 4 &&
        known.has(word) &&
        !technical.some((w) => w.startsWith(word) && w.length > word.length + 2)))
  )
    return null;
  if (word.length >= 3) {
    const repeated = line
      .slice(0, -word.length)
      .match(/\p{L}+/gu)
      ?.reverse()
      .find((w) => w.length > word.length && fold(w).startsWith(word));
    if (repeated) return repeated.slice(word.length);
  }
  const candidate = wordCandidate(word, parts);
  if (!candidate || candidate.length <= word.length) return null;
  const suffix = candidate.slice(word.length);
  const pair = fold((parts.at(-2) ?? "") + " " + candidate);
  const after = next.get(pair) ?? next.get(fold(candidate));
  if (after && Number.parseInt(after, 10) >= (next.has(pair) ? 40 : 65)) {
    return suffix + " " + after.split(" ")[1];
  }
  return suffix;
}
