import { continuations, vocabulary } from "./predictionTable";

// Immediate sentence matches also work on clients without an on-device model.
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
  "Can you change this so that it works on mobile too?",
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
  "I have a question about how this works.",
  "I was thinking about this.",
  "I just wanted to make sure",
  "I want this to work on iOS too.",
  "I don't want to have to do this every time.",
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

export function sentWord(value: string, history: string) {
  const word = /(?:^|\s)([a-z]{3,24})\.?$/i.exec(value)?.[1]?.toLowerCase();
  if (!word) return undefined;
  const pattern = new RegExp("\\b" + word + "\\b", "i");
  const found = pattern.exec(history);
  if (!found) return undefined;
  // The native editor already receives one matching word. Preserve distinctive product
  // casing from recent prose without passing it a transcript or learning a new word.
  const line = history.slice(history.lastIndexOf("\n", found.index) + 1).split("\n", 1)[0] ?? "";
  return /[a-z][A-Z]/.test(found[0]) &&
    !/[/@=_`]|password|secret|token|api[ -]?key|bearer|credential|passphrase/i.test(line)
    ? found[0]
    : word;
}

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

export function predictedWords(context: string) {
  return next.get(context)?.split(" ").slice(1);
}

const fold = (text: string) => text.toLowerCase().replaceAll("’", "'");
const phrases = fold(starters);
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
      const rest = source.slice(at + prefix.length, at + prefix.length + 221);
      const suffix = rest.match(/^(?: ?[\p{L}’'-]{1,22},?(?=[ .?!;:\n]|$)){1,48}[.?!]?/u)?.[0];
      if (!suffix || suffix.length > 220 || /[:/]/.test(rest[suffix.length] ?? "")) continue;
      if (count === 1) continue;
      const words = prefix.trimEnd().split(" ").length;
      if (words < 2) continue;
      if (!fromHistory && words < 3) continue;
      return suffix;
    }
  }
  return null;
}

export function inlinePrediction(value: string, history = ""): string | null {
  const line = value.slice(-300).split("\n").at(-1) ?? "";
  const parts = proseTail(line);
  if (!parts || parts.length < 2) return null;
  const suffix = phraseSuffix(parts, history);
  if (!suffix || suffix.trim().length < 7 || !/\p{L}.*\s+\p{L}/u.test(suffix)) return null;
  return suffix;
}
