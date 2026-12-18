/* Copied from hud-kit/web/textarea/hudTextArea.ts by hud-kit bin/sync-into. Edit it there, then run it again. */
// HUD Kit · Text Area rules: what typing does in any multiline field a person writes in.
// Behaviour only: no framework, DOM, colours or fonts. Hosts (Slub's Tiptap editor, a plain
// <textarea> through `bindTextArea`) call these on each typed character and apply the edit.
// App-specific powers (Slub's #project tags, an agent's own commands) are adapters the host passes
// in; this file never imports them.

/** prose: every transform. plain: wrapping only. code: wrapping only, and the host shows monospace. */
export type TextAreaMode = "prose" | "plain" | "code";

/** Replace `from`..`to` of the field's text with `insert`, then put the caret (or selection) at `select`. */
export type TextAreaEdit = {
  from: number;
  to: number;
  insert: string;
  select: { start: number; end: number };
  /** What the replaced span said, so Backspace right after can put it back. */
  original?: string;
};

// ── Protection ──────────────────────────────────────────────────────────────────────────────────

/** True inside an open `code span` or ``` fence. */
export function insideCode(before: string): boolean {
  const fences = before.match(/^ {0,3}```/gm)?.length ?? 0;
  if (fences % 2 === 1) return true;
  const line = before.slice(before.lastIndexOf("\n") + 1);
  let width = 0;
  for (const [ticks] of line.matchAll(/(?<![\\`])`+/g)) {
    if (!width) width = ticks.length;
    else if (width === ticks.length) width = 0;
  }
  return width !== 0;
}

/** The word being typed looks like a link, address or path, so its punctuation is literal. */
export function insideLink(before: string): boolean {
  const token = /\S*$/.exec(before)?.[0] ?? "";
  return /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:|\/|~\/|\.\.?\/)|[\w-]\/[\w-]|@[\w-]+\.[a-z]/i.test(token);
}

/** The line reads as a shell command or code, which keeps `--`, `->` and friends as typed. */
export function commandLine(before: string): boolean {
  const line = before.slice(before.lastIndexOf("\n") + 1);
  return /^\s*(?:[$>]\s|(?:git|bun|npm|cd|echo|curl|sudo|const|let|var|func|function|import|export|def|return|pip|ls|mkdir|ssh|python3?|docker|node|xcodebuild|brew|make)(?:\s|$))/.test(
    line,
  );
}

/** Literal context for transforms: plain/code mode, code spans and fences, links, command lines. */
export function protectedAt(before: string, mode: TextAreaMode): boolean {
  return mode !== "prose" || insideCode(before) || insideLink(before) || commandLine(before);
}

// ── Smart symbols ───────────────────────────────────────────────────────────────────────────────

/**
 * Typed pairs and what they become. `immediate` ones change on their last character. The others
 * are the start of a longer symbol (`<-` of `<->`, `<=` of `<=>`, `!=` of `!==`), so they change
 * when the next character shows they're finished.
 */
export const SMART_SYMBOLS: readonly { typed: string; becomes: string; immediate: boolean }[] = [
  { typed: "<->", becomes: "↔", immediate: true },
  { typed: "<=>", becomes: "⇔", immediate: true },
  { typed: "->", becomes: "→", immediate: true },
  { typed: "=>", becomes: "⇒", immediate: true },
  { typed: ">=", becomes: "≥", immediate: true },
  { typed: "<-", becomes: "←", immediate: false },
  { typed: "<=", becomes: "≤", immediate: false },
  { typed: "!=", becomes: "≠", immediate: false },
];
const longer = (typed: string) =>
  SMART_SYMBOLS.some((s) => s.typed.length >= typed.length && s.typed.startsWith(typed));
/** At the start, or after a space, an opening bracket or a quote. */
const freeStanding = (lead: string) => lead === "" || /[\s([{"'“‘]$/u.test(lead);

/**
 * The edit for typing `typed` (one character) at the end of `before`, or null to type it as is.
 * `start` is where `before` ends in the field. The typed character is part of the edit.
 */
export function smartSymbolEdit(before: string, typed: string, start: number, mode: TextAreaMode): TextAreaEdit | null {
  if (typed.length !== 1 || protectedAt(before, mode)) return null;
  const text = before + typed;
  for (const symbol of SMART_SYMBOLS) {
    if (!symbol.immediate || !text.endsWith(symbol.typed)) continue;
    // Only a symbol standing on its own: `a->b`, `x=>y`, `-->` and `>>=` read as code.
    if (!freeStanding(text.slice(0, -symbol.typed.length))) continue;
    const from = start - (symbol.typed.length - 1);
    return edit(from, start, symbol.becomes, symbol.typed.slice(0, -1) + typed);
  }
  for (const symbol of SMART_SYMBOLS) {
    if (symbol.immediate || !before.endsWith(symbol.typed)) continue;
    // Still growing (`<-` then `>`), or a longer operator (`<==`, `!==`).
    if (longer(symbol.typed + typed) || /[-=<>!]/.test(typed)) continue;
    if (!freeStanding(before.slice(0, -symbol.typed.length))) continue;
    const from = start - symbol.typed.length;
    return edit(from, start, symbol.becomes + typed, symbol.typed + typed);
  }
  // Spaced double hyphen is a dash; `--flag` stays.
  if (typed === " " && /(?:^|\s)--$/.test(before)) {
    return edit(start - 2, start, "— ", "-- ");
  }
  return null;
}

function edit(from: number, to: number, insert: string, original: string): TextAreaEdit {
  const end = from + insert.length;
  return { from, to, insert, select: { start: end, end }, original };
}

/** After `applied`, Backspace with the caret right after it restores what was typed. */
export function revertEdit(applied: TextAreaEdit, caret: number): TextAreaEdit | null {
  if (applied.original === undefined || caret !== applied.from + applied.insert.length) return null;
  const end = applied.from + applied.original.length;
  return { from: applied.from, to: caret, insert: applied.original, select: { start: end, end } };
}

// ── Wrapping a selection ────────────────────────────────────────────────────────────────────────

export const WRAP_PAIRS: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["“", "”"],
  ["‘", "’"],
]);

/**
 * Typing an opening quote or bracket over selected text wraps it and keeps it selected, so a
 * second mark wraps again. A backtick over several lines makes a fence. Works in every mode.
 */
export function wrapSelectionEdit(selected: string, typed: string, from: number): TextAreaEdit | null {
  const close = WRAP_PAIRS.get(typed);
  if (!close || !selected) return null;
  if (typed === "`" && selected.includes("\n")) {
    const insert = "```\n" + selected.replace(/\n$/, "") + "\n```";
    return { from, to: from + selected.length, insert, select: { start: from + 4, end: from + 4 + selected.replace(/\n$/, "").length } };
  }
  return {
    from,
    to: from + selected.length,
    insert: typed + selected + close,
    select: { start: from + 1, end: from + 1 + selected.length },
  };
}

// ── Slash commands ──────────────────────────────────────────────────────────────────────────────

export type SlashContext = { now: Date; mode: TextAreaMode };
export type SlashResult = { insert: string; caretOffset?: number } | { mode: TextAreaMode };
export type SlashCommand = {
  name: string;
  description: string;
  run: (context: SlashContext) => SlashResult;
};

/** The `/word` being typed at the caret: at a line start or after a space, never in code or a path. */
export function slashTrigger(before: string): { start: number; query: string } | null {
  const match = /(?:^|\s)\/([\w-]*)$/.exec(before);
  if (!match || insideCode(before)) return null;
  const query = match[1] ?? "";
  return { start: before.length - query.length - 1, query };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Local commands every field offers. They edit the field; nothing is sent anywhere. */
export const BASIC_SLASH_COMMANDS: readonly SlashCommand[] = [
  {
    name: "code",
    description: "Insert a code block",
    run: () => ({ insert: "```\n\n```", caretOffset: 4 }),
  },
  { name: "quote", description: "Start a quoted line", run: () => ({ insert: "> " }) },
  { name: "todo", description: "Start a checklist item", run: () => ({ insert: "- [ ] " }) },
  {
    name: "date",
    description: "Insert today's date",
    run: ({ now }) => ({ insert: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` }),
  },
  {
    name: "time",
    description: "Insert the time",
    run: ({ now }) => ({ insert: `${pad(now.getHours())}:${pad(now.getMinutes())}` }),
  },
  { name: "plain", description: "Type literally: no autocorrect or symbols", run: () => ({ mode: "plain" }) },
  { name: "prose", description: "Turn autocorrect and symbols back on", run: () => ({ mode: "prose" }) },
];

/** Exact, then prefix, then word prefix, then substring, then in-order letters (fuzzy). */
export function rankSlashCommands<T extends { name: string; description?: string }>(query: string, commands: readonly T[]): T[] {
  const q = query.toLowerCase();
  const score = (command: T) => {
    const name = command.name.toLowerCase();
    if (!q) return 1;
    if (name === q) return 6;
    if (name.startsWith(q)) return 5;
    if (name.split(/[-_]/).some((part) => part.startsWith(q))) return 4;
    if (name.includes(q)) return 3;
    let index = 0;
    for (const char of name) if (char === q[index]) index++;
    if (index === q.length) return 2;
    return (command.description ?? "").toLowerCase().includes(q) ? 1.5 : 0;
  };
  return commands
    .map((command, order) => ({ command, order, score: score(command) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((entry) => entry.command);
}

/** The edit that replaces the typed `/query` with a command's text, or the mode it switches to. */
export function slashEdit(
  trigger: { start: number; query: string },
  command: SlashCommand,
  context: SlashContext,
): { edit: TextAreaEdit; mode?: TextAreaMode } {
  const result = command.run(context);
  const to = trigger.start + trigger.query.length + 1;
  if ("mode" in result) {
    return { edit: { from: trigger.start, to, insert: "", select: { start: trigger.start, end: trigger.start } }, mode: result.mode };
  }
  const caret = trigger.start + (result.caretOffset ?? result.insert.length);
  return { edit: { from: trigger.start, to, insert: result.insert, select: { start: caret, end: caret } } };
}

// ── Adapters ────────────────────────────────────────────────────────────────────────────────────

/** App powers a host adds to its fields: more commands, or a key it handles first (Slub's # tags). */
export type TextAreaAdapter = {
  id: string;
  slashCommands?: readonly SlashCommand[];
};

export function slashCommandsFor(adapters: readonly TextAreaAdapter[] = [], basics = BASIC_SLASH_COMMANDS): SlashCommand[] {
  const seen = new Set<string>();
  const all: SlashCommand[] = [];
  for (const command of [...adapters.flatMap((adapter) => adapter.slashCommands ?? []), ...basics]) {
    if (seen.has(command.name)) continue;
    seen.add(command.name);
    all.push(command);
  }
  return all;
}

// ── Plain <textarea> binding ────────────────────────────────────────────────────────────────────

type TextAreaLike = {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
  addEventListener(type: "beforeinput", listener: (event: InputEvent) => void): void;
  removeEventListener(type: "beforeinput", listener: (event: InputEvent) => void): void;
  ownerDocument: { execCommand?(command: string, ui?: boolean, value?: string): boolean };
  dispatchEvent(event: Event): boolean;
};

/**
 * Wires smart symbols, wrapping and Backspace-to-revert into a plain `<textarea>`. Edits go through
 * `insertText` so the browser's own Undo steps back through them. Composition (IME, dictation),
 * paste and drops are never rewritten.
 */
export function bindTextArea(field: TextAreaLike, options: { mode?: () => TextAreaMode } = {}) {
  let last: TextAreaEdit | null = null;
  const apply = (next: TextAreaEdit) => {
    field.setSelectionRange(next.from, next.to);
    const inserted = field.ownerDocument.execCommand?.("insertText", false, next.insert);
    if (!inserted) {
      field.value = field.value.slice(0, next.from) + next.insert + field.value.slice(next.to);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    field.setSelectionRange(next.select.start, next.select.end);
  };
  const onBeforeInput = (event: InputEvent) => {
    if (event.isComposing || !event.cancelable) return;
    const mode = options.mode?.() ?? "prose";
    const { selectionStart: start, selectionEnd: end, value } = field;
    if (event.inputType === "deleteContentBackward" && last && start === end) {
      const undo = revertEdit(last, start);
      last = null;
      if (undo) {
        event.preventDefault();
        apply(undo);
      }
      return;
    }
    last = null;
    if (event.inputType !== "insertText" || !event.data) return;
    const next =
      start !== end
        ? wrapSelectionEdit(value.slice(start, end), event.data, start)
        : smartSymbolEdit(value.slice(0, start), event.data, start, mode);
    if (!next) return;
    event.preventDefault();
    apply(next);
    if (start === end) last = next;
  };
  field.addEventListener("beforeinput", onBeforeInput);
  return { destroy: () => field.removeEventListener("beforeinput", onBeforeInput) };
}
