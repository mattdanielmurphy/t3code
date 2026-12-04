/**
 * Accidental-Enter guard: a plain Enter on a message that looks like a slip is held once, and a
 * second Enter with the same text always sends. Holding is cheap (one more keypress), sending a
 * half-written message to an agent is not, so the rules lean toward holding.
 */

/**
 * Another key that goes down within this long of Enter, before or after it, is a chord. Fast
 * typing rolls over: the last letter is often still down when Enter lands, but it went down well
 * before Enter. Only a near-simultaneous press reads as a slip (Matt, 2026-12-04: the old rule,
 * any key still held, raised false alarms all the time).
 */
export const ENTER_GUARD_CHORD_WINDOW_MS = 35;

// oxlint-disable-next-line t3code/no-em-dash-copy -- Dashes a message can trail off on, not copy.
const END_CHARS = new Set([",", ";", ":", "-", "–", "—", "(", "&", "+", "/"]);
const FINISHED_ENDINGS = ["--", "->", ":)", ":-)", "()"];
const DANGLING_WORDS = new Set([
  "and",
  "but",
  "or",
  "because",
  "the",
  "a",
  "an",
  "to",
  "of",
  "my",
  "your",
  "than",
]);
const MIN_WORDS = 3;

export type EnterSlipKind = "lone-letter" | "dangling-end" | "dangling-word";
export type EnterGuardHoldReason = "chord" | "unfinished";

/** Why this text looks like Enter slipped, or null when it reads as finished. */
export function classifyEnterSlip(text: string): EnterSlipKind | null {
  const t = text.trim();
  if (t === "" || t.startsWith("/") || t.includes("```")) return null;
  if (/^[A-Za-z]$/.test(t)) return "lone-letter";
  if (t.split(/\s+/).length < MIN_WORDS) return null;
  const last = Array.from(t).at(-1) ?? "";
  if (END_CHARS.has(last)) {
    if (FINISHED_ENDINGS.some((ending) => t.endsWith(ending))) return null;
    if (/https?:\/\/\S+$/.test(t)) return null;
    return "dangling-end";
  }
  const word = /[A-Za-z']+$/.exec(t)?.[0];
  // A lone capital ("option B", "look A") names something; only lowercase "a" reads as unfinished.
  if (!word || /^[A-Z]$/.test(word)) return null;
  return DANGLING_WORDS.has(word.toLowerCase()) ? "dangling-word" : null;
}

/**
 * Whether a plain Enter should send. `heldText` is the text the last hold kept back: Enter again
 * on that same text always sends, so a hold never costs more than one keypress.
 */
export function decideEnterGuard(input: {
  readonly text: string;
  readonly heldText: string | null;
  readonly chord: boolean;
}):
  | { readonly action: "send"; readonly confirmed: boolean }
  | { readonly action: "hold"; readonly reason: EnterGuardHoldReason } {
  const text = input.text.trim();
  if (input.heldText !== null && input.heldText.trim() === text) {
    return { action: "send", confirmed: true };
  }
  if (text.startsWith("/")) return { action: "send", confirmed: false };
  if (input.chord) return { action: "hold", reason: "chord" };
  return classifyEnterSlip(text)
    ? { action: "hold", reason: "unfinished" }
    : { action: "send", confirmed: false };
}

interface ChordKeyEvent {
  readonly key: string;
  readonly timeStamp: number;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
}

/** Printable keys only: modifiers, arrows, IME "Process" and dead keys never form a slip chord. */
function isChordKey(event: ChordKeyEvent): boolean {
  return (
    event.key.length === 1 && event.key !== "\n" && event.metaKey !== true && event.ctrlKey !== true
  );
}

/**
 * Tracks which typing keys are physically down so Enter can tell if it was pressed together with
 * another key. Fed raw keydown/keyup events; timestamps come from the events.
 */
export function createEnterChordTracker() {
  const down = new Map<string, number>();
  return {
    keyDown(event: ChordKeyEvent) {
      if (isChordKey(event)) down.set(event.key.toLowerCase(), event.timeStamp);
    },
    keyUp(event: ChordKeyEvent) {
      // Keys released under ⌘ never report their own keyup on macOS.
      if (event.key === "Meta") down.clear();
      else down.delete(event.key.toLowerCase());
    },
    reset() {
      down.clear();
    },
    /** True when a typing key that went down just before Enter (inside the window) is still held. */
    heldAt(enterTimeStamp: number): boolean {
      for (const at of down.values()) {
        if (enterTimeStamp - at <= ENTER_GUARD_CHORD_WINDOW_MS) return true;
      }
      return false;
    },
    /** True when this keydown, arriving after Enter, lands inside the chord window. */
    isChordAfter(event: ChordKeyEvent, enterTimeStamp: number): boolean {
      return isChordKey(event) && event.timeStamp - enterTimeStamp <= ENTER_GUARD_CHORD_WINDOW_MS;
    },
  };
}

export type EnterChordTracker = ReturnType<typeof createEnterChordTracker>;
