import type { ThreadDraftSnapshot, ThreadDraftWrite } from "./threadDraftContract.ts";

export type PendingThreadDraft = {
  readonly text: string;
  readonly base: number;
  readonly conflicted: boolean;
};

export class ThreadDraftReplica {
  private current: ThreadDraftSnapshot;
  pending: PendingThreadDraft | null;

  constructor(snapshot: ThreadDraftSnapshot, pending: PendingThreadDraft | null, legacy: string) {
    this.current = snapshot;
    this.pending =
      pending ??
      (legacy !== "" && legacy !== snapshot.text
        ? { text: legacy, base: snapshot.revision, conflicted: snapshot.revision !== 0 }
        : null);
  }

  get text() {
    return this.pending?.text ?? this.current.text;
  }

  edit(text: string) {
    if (text === this.text) return;
    this.pending = { text, base: this.current.revision, conflicted: false };
  }

  get write(): ThreadDraftWrite | undefined {
    const pending = this.pending;
    return pending && !pending.conflicted
      ? { revision: pending.base, text: pending.text }
      : undefined;
  }

  receive(snapshot: ThreadDraftSnapshot, sent: PendingThreadDraft | null) {
    if (snapshot.owner !== this.current.owner || snapshot.revision < this.current.revision) return;
    this.current = snapshot;
    const pending = this.pending;
    if (!pending) return;
    if (snapshot.text === pending.text) {
      this.pending = null;
    } else if (sent && snapshot.text === sent.text && snapshot.revision === sent.base + 1) {
      // A keystroke landed while our earlier write was travelling.
      this.pending = { ...pending, base: snapshot.revision };
    } else if (snapshot.revision !== pending.base) {
      // Preserve both sides. A deliberate new edit can replace the shared text.
      this.pending = { ...pending, conflicted: true };
    }
  }
}
