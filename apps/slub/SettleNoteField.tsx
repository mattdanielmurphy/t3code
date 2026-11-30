import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Input } from "../web/src/components/ui/input";
import { Spinner } from "../web/src/components/ui/spinner";
import { SETTLEMENT_NOTE_MAX_LENGTH } from "./settlement";
import { useSaveSettlement } from "./useSaveSettlement";

type SettleNoteTarget = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly key: number;
};

// The sidebar row moves to the Settled shelf (or out of sight) the moment it settles, so the
// field cannot live in the row. This module-level target lets the row's click open one field
// that the sidebar renders in a fixed spot above its footer.
let target: SettleNoteTarget | null = null;
let counter = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function openSettleNote(input: Omit<SettleNoteTarget, "key">) {
  target = { ...input, key: ++counter };
  notify();
}

function closeSettleNote(key: number) {
  if (target?.key !== key) return;
  target = null;
  notify();
}

/** A browser or the route change can steal focus right after Settle; this long it is taken back. */
const FOCUS_STEAL_WINDOW_MS = 1000;

/**
 * Shown above the sidebar footer right after a thread is settled from its row: a one-line field for
 * an optional note. Enter or leaving the field with text saves it on the settlement; Escape or
 * leaving it empty just closes it, and the thread stays settled.
 */
export function SettleNoteField() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => target,
  );
  if (current === null) return null;
  return <SettleNoteFieldBody key={current.key} target={current} />;
}

function SettleNoteFieldBody(props: { readonly target: SettleNoteTarget }) {
  const { environmentId, threadId, title, key } = props.target;
  const gt = useGT();
  const save = useSaveSettlement(environmentId, threadId);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const pressedElsewhere = useRef(false);
  const mountedAt = useRef(0);

  useEffect(() => {
    mountedAt.current = Date.now();
    inputRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      pressedElsewhere.current = true;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  const close = () => {
    finished.current = true;
    closeSettleNote(key);
  };
  const commit = async () => {
    const note = text.trim();
    if (finished.current || saving) return;
    if (note === "") return close();
    finished.current = true;
    setSaving(true);
    const saved = await save({ note });
    if (saved) return closeSettleNote(key);
    // A failure is already toasted; keep the field and the typed note so nothing is lost.
    finished.current = false;
    setSaving(false);
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={gt("Add a note to the settled thread")}
      className="flex min-w-0 flex-col gap-1 px-[var(--sidebar-content-inset)] pt-1 starting:opacity-0 transition-opacity duration-150"
    >
      <div className="flex min-w-0 items-center gap-1 text-2xs text-sidebar-muted-foreground">
        <CheckIcon className="size-3 shrink-0" aria-hidden="true" />
        <span className="shrink-0">{gt("Settled")}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <button
          type="button"
          aria-label={gt("Close")}
          className="inline-flex shrink-0 cursor-pointer items-center rounded-sm p-0.5 hover:text-foreground"
          onClick={close}
        >
          <XIcon className="size-3" aria-hidden="true" />
        </button>
      </div>
      <div className="relative">
        <Input
          nativeInput
          size="compact"
          ref={inputRef}
          value={text}
          maxLength={SETTLEMENT_NOTE_MAX_LENGTH}
          disabled={saving}
          placeholder={gt("Add a note (optional)")}
          aria-label={gt("Settlement note")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void commit();
            }
          }}
          onBlur={() => {
            if (finished.current || saving) return;
            const stolen =
              !pressedElsewhere.current && Date.now() - mountedAt.current < FOCUS_STEAL_WINDOW_MS;
            if (stolen && text.trim() === "") {
              requestAnimationFrame(() => inputRef.current?.focus());
              return;
            }
            void commit();
          }}
        />
        {saving ? (
          <Spinner size="sm" className="absolute top-1/2 right-2 -translate-y-1/2" />
        ) : null}
      </div>
    </div>
  );
}
