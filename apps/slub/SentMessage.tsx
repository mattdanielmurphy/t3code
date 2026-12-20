import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { use, useRef, useState } from "react";
import { MessageSquarePlusIcon, PencilIcon } from "lucide-react";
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
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { SlubTextArea, type SlubTextAreaHandle } from "./TextArea";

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
  const thread = ctx.threadRef;
  const key = JSON.stringify(["slub-message-edit", thread?.environmentId, thread?.threadId, id]);
  const [edit, setEdit] = useState(() => ({ key, text: own && thread ? readEdit(key) : null }));
  const text = (edit.key === key ? edit.text : readEdit(key)) ?? original;
  const save = (value: string) => {
    if (JSON.stringify(references(value)) !== JSON.stringify(references(original))) {
      throw new Error("Keep the original attachment references in place to save this edit.");
    }
    if (value === original) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    setEdit({ key, text: value });
  };
  return {
    text: own && thread ? text : original,
    actions:
      own && thread && original.trim() ? (
        <SentActions key={key} owner={key} original={original} text={text} save={save} />
      ) : null,
  };
}

type Action = "save" | "send" | "branch" | "restore";
export function SentActions({
  owner,
  original,
  text,
  save,
}: {
  owner: string;
  original: string;
  text: string;
  save?: (value: string) => void;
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
      } else if (action === "send" && send) {
        const quote = readable(comment ? text : original).replace(/^/gm, "> ");
        await send(
          quote + "\n\n" + (comment ? "" : "Correction to my earlier message:\n") + readable(final),
        );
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
          aria-label={save ? "Comment on message" : "Comment on reply"}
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
                  : "Save changes only your copy on this device. Send edit quotes the original and keeps all replies. New thread opens a text draft."}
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
                  disabled={busy || !value.trim()}
                  onClick={() => submit("save")}
                >
                  Save on this device
                </Button>
              )}
              {send && (
                <Button
                  disabled={busy || !value.trim() || (!comment && value === original)}
                  onClick={() => submit("send")}
                >
                  {comment ? "Send comment" : "Send edit"}
                </Button>
              )}
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
