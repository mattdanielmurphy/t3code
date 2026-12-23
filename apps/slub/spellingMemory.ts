// @effect-diagnostics nodeBuiltinImport:off -- A small JSON file read and written by Electron main.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** A word left alone becomes a word the Mac knows once it has been typed this many times. */
export const USES_TO_LEARN = 3;
const WORD = /^[a-z]{3,24}$/;

type Stored = {
  /** Words put back after a fix, or tech words in use: how often each has been typed on purpose. */
  kept: Record<string, number>;
  /** Words Slub taught the Mac, so they can be listed and taken back. */
  learned: string[];
  /** Words whose teaching was undone: left alone, never taught again. */
  declined: string[];
};

export type SpellingMemory = ReturnType<typeof spellingMemory>;

/**
 * What one profile has taught Slub about spelling. Putting a word back after a fix means Slub
 * never changes it again. A word left alone (put back, or a known tech word) is taught to the Mac
 * after `USES_TO_LEARN` deliberate uses, so its red underline goes away everywhere. The file lives
 * in the profile's home; a missing or damaged one means nothing has been learned. A keyboard helper
 * may add words to the same file, so a change on disk is picked up at the next word.
 */
export function spellingMemory(file: string, tech: ReadonlySet<string>) {
  let stored: Stored | undefined;
  let seen = "";
  function version() {
    try {
      const { ino, mtimeMs, size } = NodeFS.statSync(file);
      return `${ino}:${mtimeMs}:${size}`;
    } catch {
      return "";
    }
  }
  function read(): Stored {
    const now = version();
    if (stored && (now === "" || now === seen)) return stored;
    seen = now;
    const next: Stored = { kept: {}, learned: [], declined: [] };
    try {
      const raw: unknown = JSON.parse(NodeFS.readFileSync(file, "utf8"));
      if (raw && typeof raw === "object") {
        const { kept, learned, declined } = raw as Partial<Record<keyof Stored, unknown>>;
        if (kept && typeof kept === "object")
          for (const [word, uses] of Object.entries(kept))
            if (WORD.test(word) && typeof uses === "number" && uses > 0)
              next.kept[word] = Math.floor(uses);
        const words = (list: unknown) =>
          Array.isArray(list)
            ? list.filter((word) => typeof word === "string" && WORD.test(word))
            : [];
        next.learned = words(learned);
        next.declined = words(declined);
      }
      stored = next;
    } catch {
      // No file yet, or one that cannot be read: keep what is known and never crash typing.
    }
    return (stored ??= next);
  }
  function write(memory: Stored) {
    try {
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      NodeFS.writeFileSync(temporary, JSON.stringify(memory, null, 2) + "\n");
      NodeFS.renameSync(temporary, file);
      seen = version();
    } catch {
      // A read-only home loses what was learned this session, nothing more.
    }
  }
  return {
    /** True when Slub must not auto-correct `word`. */
    leaves(word: string) {
      const memory = read();
      return (
        tech.has(word) ||
        word in memory.kept ||
        memory.learned.includes(word) ||
        memory.declined.includes(word)
      );
    },
    /** The person restored `word` after Slub changed it. That counts as its first use. */
    putBack(word: string) {
      const memory = read();
      if (!WORD.test(word) || memory.learned.includes(word) || memory.declined.includes(word))
        return;
      if (word in memory.kept) return;
      memory.kept[word] = 1;
      write(memory);
    },
    /**
     * The person finished typing `word`. Returns true the one time this makes it a learned word:
     * the caller then teaches the Mac.
     */
    used(word: string) {
      const memory = read();
      if (!WORD.test(word) || memory.learned.includes(word) || memory.declined.includes(word))
        return false;
      if (!(word in memory.kept) && !tech.has(word)) return false;
      const uses = (memory.kept[word] ?? 0) + 1;
      if (uses < USES_TO_LEARN) memory.kept[word] = uses;
      else {
        delete memory.kept[word];
        memory.learned.push(word);
      }
      write(memory);
      return uses >= USES_TO_LEARN;
    },
    /** Undo of a teaching: Slub still leaves `word` alone, and never teaches it again. */
    decline(word: string) {
      const memory = read();
      if (!memory.learned.includes(word)) return false;
      memory.learned = memory.learned.filter((item) => item !== word);
      memory.declined.push(word);
      write(memory);
      return true;
    },
    /** Forget `word` entirely: Slub may correct it again. True when the Mac was taught it. */
    forget(word: string) {
      const memory = read();
      const taught = memory.learned.includes(word);
      if (!taught && !(word in memory.kept) && !memory.declined.includes(word)) return false;
      delete memory.kept[word];
      memory.learned = memory.learned.filter((item) => item !== word);
      memory.declined = memory.declined.filter((item) => item !== word);
      write(memory);
      return taught;
    },
    list() {
      const memory = read();
      return {
        kept: [...Object.keys(memory.kept), ...memory.declined].toSorted(),
        learned: memory.learned.toSorted(),
      };
    },
  };
}
