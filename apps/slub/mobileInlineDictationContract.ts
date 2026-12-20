import {
  correctDictation,
  initializeDictationCorrections,
  learnDictationEdit,
} from "./dictationCorrections";
import { InlineDictation } from "./inlineDictation";

type Selection = { start: number; end: number };
type Draft = { ownerKey: string; text: string; selection: Selection };
type Target = {
  readonly ownerKey: string;
  readonly readDraft: () => Draft | null;
  readonly commitDraft: (text: string, selection: Selection) => void;
  readonly maxLength?: number | undefined;
};

export function loadMobileCorrections(
  storage: Parameters<typeof initializeDictationCorrections>[0],
  accountId: string | null,
) {
  const scopedKey = (key: string) => JSON.stringify([key, accountId]);
  return initializeDictationCorrections({
    getItem: (key) => storage.getItem(scopedKey(key)),
    setItem: (key, value) => storage.setItem(scopedKey(key), value),
  });
}

// One recording owns one span, including the gap between a failed stop and Retry.
export class MobileInlineDictation {
  private span: InlineDictation | undefined;
  private finalized = false;
  private manual: { before: string; after: string } | null = null;
  private learned = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly target: Target,
    private readonly initial: Draft,
  ) {}

  private read() {
    const draft = this.target.readDraft();
    return draft?.ownerKey === this.initial.ownerKey ? draft : null;
  }

  preview(transcript: string) {
    const draft = this.read();
    if (!draft || this.finalized || !transcript.trim()) return;
    const next = this.update(draft, transcript, "auto");
    if (next && next.text !== draft.text) this.target.commitDraft(next.text, next.selection);
  }

  resolve(transcript: string, locale: string) {
    const draft = this.read();
    if (!draft) return { kind: "stale" } as const;
    if (!transcript.trim()) return { kind: "empty" } as const;
    const next = this.update(draft, transcript, locale);
    if (!next) return { kind: "stale" } as const;
    this.finalized = true;
    this.scheduleLearning();
    return { kind: "commit", text: next.text, selection: next.selection } as const;
  }

  private update(draft: Draft, transcript: string, locale: string) {
    const machine = correctDictation(transcript);
    // Never let the answer field's length clamp delete an existing suffix.
    const limit = this.target.maxLength;
    if (limit !== undefined && machine.trim().length > limit) return null;
    this.span ??= new InlineDictation(this.initial, locale);
    const candidate = limit === undefined ? this.span : this.span.fork();
    const next = candidate.update(draft, machine);
    if (limit !== undefined && next.text.length > limit) return null;
    this.span = candidate;
    return next;
  }

  // Only native typing events opt in to learning. Preview writes, remote draft
  // sync, automatic formatting and an unchanged Retry are never training data.
  onEdit(owner: string | null, text: string) {
    if (owner !== this.initial.ownerKey || !this.span || this.learned) return;
    this.span.observe({ text, selection: { start: text.length, end: text.length } });
    this.manual = this.span.correction();
    this.scheduleLearning();
  }

  private scheduleLearning() {
    clearTimeout(this.timer);
    const change = this.manual;
    if (!this.finalized || !change || this.learned) return;
    this.timer = setTimeout(() => {
      if (!this.span?.correction() || !this.read()) return;
      this.learned = true;
      learnDictationEdit(change);
    }, 1200);
  }

  dispose() {
    clearTimeout(this.timer);
  }
}
