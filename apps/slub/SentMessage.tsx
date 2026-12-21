import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { CommandId } from "@t3tools/contracts";
import { use, useEffect, useRef, useState } from "react";
import {
  AlertCircleIcon,
  CheckIcon,
  Clock3Icon,
  MessageSquarePlusIcon,
  PencilIcon,
} from "lucide-react";
import { TimelineRowCtx } from "../web/src/components/chat/timelineRowContext";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogPanel,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../web/src/components/ui/dialog";
import { newMessageId, randomUUID } from "../web/src/lib/utils";
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { SlubTextArea, type SlubTextAreaHandle } from "./TextArea";
import { SentMessageEditsContext, sendingEdits, type SavedEdit } from "./sentMessageEdits";
import { sentMessageEditText } from "./sentMessageEditText";

const readable = (text: string) => replaceComposerContextReferences(text, (ref) => ref.label);
const references = (text: string) =>
  collectComposerContextReferences(text).map((ref) => ref.source);

function readEdit(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useSentMessage(id: string, original: string, own: boolean) {
  const ctx = use(TimelineRowCtx);
  const edits = use(SentMessageEditsContext);
  const thread = ctx.threadRef;
  const key = JSON.stringify(["slub-message-edit", thread?.environmentId, thread?.threadId, id]);
  const saved = own && edits ? edits.edits[id] : undefined;
  const legacy = own ? edits?.legacy.get(id) : undefined;
  const text =
    own && thread ? (saved?.text ?? legacy?.text ?? readEdit(key) ?? original) : original;
  const delivery = saved
    ? saved.attempt.phase === "local"
      ? null
      : edits?.status(saved.attempt.messageId)
    : legacy
      ? edits?.status(legacy.messageId)
      : null;
  const persistedPhase = saved?.attempt.phase;
  const phase =
    delivery ??
    (saved && persistedPhase === "sending" && !sendingEdits.has(saved.attempt.commandId)
      ? "unconfirmed"
      : persistedPhase);
  const persist = edits?.save;
  // Remember the terminal acknowledgement when this message pages out of thread history.
  useEffect(() => {
    if (
      !saved ||
      !persist ||
      (delivery !== "delivered" && delivery !== "failed") ||
      saved.attempt.phase === delivery
    )
      return;
    try {
      persist(id, { ...saved, attempt: { ...saved.attempt, phase: delivery } });
    } catch {
      // Keep showing the server's status if local storage becomes unavailable.
    }
  }, [delivery, id, persist, saved]);
  const pending = phase === "queued" || phase === "sending" || phase === "accepted";
  const retryable = phase === "failed" || phase === "rejected" || phase === "unconfirmed";
  const canSend = own && thread && edits && ctx.canOperateThread;
  const transmit = (edit: SavedEdit) => {
    if (!edits || sendingEdits.has(edit.attempt.commandId)) return;
    const attempt = { ...edit.attempt, phase: "sending" as const };
    sendingEdits.add(attempt.commandId);
    try {
      edits.save(id, { ...edit, attempt });
    } catch (error) {
      sendingEdits.delete(attempt.commandId);
      throw error;
    }
    void edits
      .send(sentMessageEditText(readable(edit.base), readable(edit.text)), attempt)
      .catch(() => "unconfirmed" as const)
      .then((result) => {
        sendingEdits.delete(attempt.commandId);
        edits.finish(id, attempt, result);
      });
  };
  const nextAttempt = () => ({
    messageId: newMessageId(),
    commandId: CommandId.make(randomUUID()),
    phase: "sending" as const,
  });
  const save = (value: string) => {
    if (JSON.stringify(references(value)) !== JSON.stringify(references(original))) {
      throw new Error("Keep the original attachment references in place to save this edit.");
    }
    if (value === text) return;
    const base = phase === "delivered" ? text : (saved?.base ?? original);
    const edit = {
      text: value,
      base,
      previousIds: saved ? [...saved.previousIds, saved.attempt.messageId] : [],
      attempt: nextAttempt(),
    };
    if (readable(base) === readable(value)) {
      edits?.save(id, { ...edit, attempt: { ...edit.attempt, phase: "local" } });
      return;
    }
    transmit(edit);
  };
  const retry = () => {
    if (!canSend || !retryable || (!saved && !legacy)) return;
    try {
      if (saved && phase === "unconfirmed") transmit(saved);
      else
        transmit({
          text,
          base: saved?.base ?? original,
          previousIds: saved ? [...saved.previousIds, saved.attempt.messageId] : [],
          attempt: nextAttempt(),
        });
    } catch {
      // The existing edit remains available for another retry.
    }
  };
  const status =
    phase === "delivered"
      ? "Edit delivered"
      : phase === "queued"
        ? "Earlier edit queued"
        : phase === "unconfirmed"
          ? "Edit delivery unconfirmed"
          : retryable
            ? "Edit not delivered"
            : pending
              ? "Edit pending"
              : text !== original
                ? "Edited on this device"
                : null;
  return {
    text,
    status: status ? (
      <div className="mt-1 flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
        <span
          role="status"
          className="inline-flex items-center gap-1"
          data-sent-edit-status={phase}
        >
          {pending ? (
            <Clock3Icon className="size-3" />
          ) : retryable ? (
            <AlertCircleIcon className="size-3" />
          ) : (
            <CheckIcon className="size-3" />
          )}
          {status}
        </span>
        {retryable && canSend ? (
          <Button size="xs" variant="ghost" onClick={retry}>
            Retry edit
          </Button>
        ) : null}
      </div>
    ) : null,
    actions:
      own && thread && original.trim() ? (
        <SentActions
          key={key}
          owner={key}
          original={original}
          text={text}
          {...(canSend ? { save } : {})}
          userMessage
          editDisabled={pending || phase === "unconfirmed"}
        />
      ) : null,
  };
}

type Action = "save" | "send" | "branch" | "restore";
export function SentActions({
  owner,
  original,
  text,
  save,
  editDisabled,
  userMessage,
}: {
  owner: string;
  original: string;
  text: string;
  save?: (value: string) => void;
  editDisabled?: boolean;
  userMessage?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const newThread = useNewThreadHandler();
  const [mode, setMode] = useState<"edit" | "comment" | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<SlubTextAreaHandle>(null);
  const comment = mode === "comment";
  const edited = original !== text;
  const send = ctx.canOperateThread ? ctx.onSendAppMessage : undefined;
  const project = ctx.inlineQuestionProjectId;
  const environment = ctx.activeThreadEnvironmentId;
  const open = (next: "comment" | "edit") => {
    setValue(next === "comment" ? "" : text);
    setError("");
    setMode(next);
  };
  async function apply(action: Action, final: string) {
    if (!final.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "branch" && project) {
        const draft = await newThread(scopeProjectRef(environment, project), {
          prompt: readable(final),
        });
        if (!draft) throw new Error("Couldn’t open a new thread.");
      } else if (action === "send" && send && comment) {
        const quote = readable(text).replace(/^/gm, "> ");
        await send(quote + "\n\n" + readable(final));
      } else if (action === "save" || action === "restore") {
        save?.(action === "restore" ? original : final);
      } else return;
      setMode(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Couldn’t finish. Your text is still here.",
      );
    } finally {
      setBusy(false);
    }
  }
  const submit = (action: Action) =>
    field.current?.submitAfterDictation((final) => void apply(action, final));
  return (
    <>
      {save && (
        <Button
          size="xs"
          variant="ghost"
          aria-label="Edit message"
          title="Edit message"
          disabled={editDisabled}
          onClick={() => open("edit")}
        >
          <PencilIcon className="size-3" />
          {edited && "Edited"}
        </Button>
      )}
      {send && (
        <Button
          size="xs"
          variant="ghost"
          aria-label={userMessage ? "Comment on message" : "Comment on reply"}
          title="Comment on message"
          onClick={() => open("comment")}
        >
          <MessageSquarePlusIcon className="size-3" />
        </Button>
      )}
      {mode && (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next && !busy) setMode(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{comment ? "Comment on message" : "Edit message"}</DialogTitle>
              <DialogDescription>
                {comment
                  ? "Your comment will quote this message in the current thread."
                  : "Save updates this message and sends the changes to the thread. All replies stay in place."}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {(comment || edited) && (
                <blockquote className="mb-3 max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">
                  {readable(comment ? text : original)}
                </blockquote>
              )}
              <SlubTextArea
                variant="comment"
                value={value}
                onChange={setValue}
                disabled={busy}
                ariaLabel={comment ? "Comment" : "Revised message"}
                placeholder={comment ? "Add a comment…" : "Edit your message…"}
                environmentId={environment}
                projectId={project}
                ownerKey={owner}
                handleRef={field}
                editorTestId="sent-message-editor"
                predictionHistory={() => original}
                onSubmit={() => submit(comment ? "send" : "save")}
                onCancel={() => !busy && setMode(null)}
              />
              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter className="flex-wrap">
              <Button variant="ghost" disabled={busy} onClick={() => setMode(null)}>
                Cancel
              </Button>
              {!comment && edited && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void apply("restore", original)}
                >
                  Restore original
                </Button>
              )}
              {!comment && project && (
                <Button
                  variant="outline"
                  disabled={busy || !value.trim()}
                  onClick={() => submit("branch")}
                >
                  New thread
                </Button>
              )}
              {!comment && (
                <Button
                  variant="outline"
                  disabled={busy || !value.trim() || value === text}
                  onClick={() => submit("save")}
                >
                  Save
                </Button>
              )}
              {send && comment && (
                <Button disabled={busy || !value.trim()} onClick={() => submit("send")}>
                  Send comment
                </Button>
              )}
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
