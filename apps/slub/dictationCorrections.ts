import { correctedWord, correctSpeech, learnable } from "./sharedCorrections";
import { rules } from "./keyboardRules";

type Edit = { before: string; after: string };
interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}
const key = "slub.corrections.v1";
const capacity = 200;

function pair({ before, after }: Edit): [string, string] | undefined {
  if (before === after || Math.abs(before.length - after.length) > 2) return;
  const words = /[a-zA-Z]+/g;
  const old = before.matchAll(words);
  const fresh = after.matchAll(words);
  for (const word of old) {
    const next = fresh.next().value;
    if (!next) return;
    if (word[0] === next[0]) continue;
    const at = word.index;
    const end = at + word[0].length;
    if (
      next.index !== at ||
      !learnable(word[0], next[0]) ||
      !/(?:^|[\s([])$/u.test(before.slice(0, at)) ||
      !/^(?:$|[\s,;:!?)\]…]|\.(?![\p{L}\p{N}]))/u.test(before.slice(end)) ||
      before.slice(0, at) !== after.slice(0, at) ||
      before.slice(end) !== after.slice(at + next[0].length)
    )
      return;
    for (const literal of before.matchAll(new RegExp(rules.literal, "giu"))) {
      if (literal.index <= at && literal.index + literal[0].length > at) return;
    }
    return [word[0], next[0]];
  }
}

// Replay only isolated spelling pairs. A second independent edit confirms a replacement.
// A conflicting edit or a reversal withdraws the old spelling immediately.
class Dictionary {
  readonly confirmed = new Map<string, string>();
  private readonly pending = new Map<string, string>();
  private readonly history: [string, string][] = [];

  observe(heard: string, corrected: string) {
    if (!learnable(heard, corrected)) return;
    const from = heard.toLowerCase();
    const to = corrected.toLowerCase();
    if (this.confirmed.get(to)?.toLowerCase() === from) this.confirmed.delete(to);
    this.pending.delete(to);
    if (this.pending.get(from) === corrected) this.confirmed.set(from, corrected);
    else {
      this.confirmed.delete(from);
      this.pending.set(from, corrected);
    }
    this.history.push([heard, corrected]);
    if (this.history.length > capacity) {
      this.confirmed.clear();
      this.pending.clear();
      const recent = this.history.splice(0).slice(-capacity);
      for (const item of recent) this.observe(...item);
    }
  }

  load(raw: string | null) {
    if (!raw || raw.length > 32000) return;
    try {
      const list: unknown = JSON.parse(raw);
      if (!Array.isArray(list)) return;
      for (const entry of list.slice(-capacity)) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string") {
          this.observe(entry[0], entry[1]);
        }
      }
    } catch {
      // Unavailable storage never blocks dictation.
    }
  }

  forget(word: string) {
    const lower = word.toLowerCase();
    if (!this.pending.has(lower) && !this.confirmed.has(lower)) return false;
    this.pending.delete(lower);
    this.confirmed.delete(lower);
    for (let i = this.history.length - 1; i >= 0; --i) {
      if (this.history[i]?.[0].toLowerCase() === lower) this.history.splice(i, 1);
    }
    return true;
  }

  serialize() {
    return JSON.stringify(this.history);
  }
}

let active = new Dictionary();
let storage: Storage | undefined;
let loading: [string, string][] | undefined;
let saving = Promise.resolve();
let browserLoaded = false;

function current() {
  if (!browserLoaded) {
    browserLoaded = true;
    try {
      active.load(globalThis.localStorage?.getItem(key));
    } catch {
      // A private browser may disallow storage.
    }
  }
  return active;
}

function save() {
  const target = storage;
  const data = active.serialize();
  if (target) {
    saving = saving.then(() => target.setItem(key, data)).catch(() => {});
  } else {
    try {
      globalThis.localStorage?.setItem(key, data);
    } catch {
      // Stay in memory.
    }
  }
}

export async function initializeDictationCorrections(target: Storage): Promise<void> {
  browserLoaded = true;
  storage = target;
  const dictionary = (active = new Dictionary());
  const edits = (loading = [] as [string, string][]);
  await saving;
  let raw: string | null = null;
  try {
    raw = await target.getItem(key);
  } catch {
    // The local dictionary can still learn in memory.
  }
  if (active !== dictionary) return;
  dictionary.load(raw);
  loading = undefined;
  for (const edit of edits) dictionary.observe(...edit);
  if (edits.length) save();
}

export function learnDictationEdit(edit: Edit): void {
  const change = pair(edit);
  if (!change) return;
  if (loading) {
    loading.push(change);
    return;
  }
  current().observe(...change);
  save();
}

export function correctDictation(text: string): string {
  return correctSpeech(text, current().confirmed);
}

export function forgetDictationCorrection(word: string) {
  if (current().forget(word)) save();
}

export function correctTypedWord(word: string) {
  return correctedWord(word, current().confirmed);
}
