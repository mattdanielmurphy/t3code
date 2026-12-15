import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../web/src/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../web/src/components/ui/dialog";
import { Input } from "../web/src/components/ui/input";
import { Textarea } from "../web/src/components/ui/textarea";
import { useComposerDraftStore, type DraftId } from "../web/src/composerDraftStore";
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { shortcutLabelForCommand } from "../web/src/keybindings";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { primaryServerKeybindingsAtom } from "../web/src/state/server";
import { handoffDraft, readClaudeChats, type ClaudeChat } from "./claudeHandoff";
import { chooseProjectForDraft, useDraftSendTarget } from "./draftSendTarget";

const helpEvent = "slub:conversation-help";
type Topic = "start" | "claude";

export function showConversationHelp(topic: Topic) {
  window.dispatchEvent(new CustomEvent(helpEvent, { detail: topic }));
}

export function ConversationHelpHost() {
  const [topic, setTopic] = useState<Topic | null>(null);
  useEffect(() => {
    const open = (event: Event) => {
      if (event instanceof CustomEvent && (event.detail === "start" || event.detail === "claude"))
        setTopic(event.detail);
    };
    window.addEventListener(helpEvent, open);
    return () => window.removeEventListener(helpEvent, open);
  }, []);
  if (topic === null) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) setTopic(null);
      }}
    >
      <DialogPopup>
        {topic === "claude" ? (
          <ContinueClaude onClose={() => setTopic(null)} />
        ) : (
          <QuickStart onContinue={() => setTopic("claude")} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function DraftGuidance({ draftId }: { draftId: DraftId }) {
  const choice = useDraftSendTarget(draftId);
  return (
    <div className="pointer-events-auto mt-2 flex max-w-full flex-wrap items-center justify-center gap-x-2 text-center text-sm text-muted-foreground">
      {choice.kind === "auto" ? (
        <T>Auto answers here or starts a thread in the right project.</T>
      ) : choice.kind === "none" ? (
        <T>Your message stays in this thread.</T>
      ) : (
        <T>Send starts a thread in the project you picked.</T>
      )}
      <Button size="xs" variant="ghost" onClick={() => showConversationHelp("start")}>
        <T>Quick tips</T>
      </Button>
    </div>
  );
}

function QuickStart({ onContinue }: { onContinue: () => void }) {
  const gt = useGT();
  const bindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  const search = shortcutLabelForCommand(bindings, "commandPalette.toggle");
  const undo = shortcutLabelForCommand(bindings, "thread.undo");
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Start with one question</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Type or dictate something like “Help me plan a recording session.” You can also paste a
            screenshot beside the words it goes with.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-3 text-sm">
          <p>
            <T>
              A thread is a conversation. Pick a project to work in its folder, or choose No project
              from the Auto menu to stay here. Type # and the first letter of a project to send just
              that part separately.
            </T>
          </p>
          <p>
            {search
              ? gt(
                  "Use Search ({shortcut}) to find a thread by title or message. Unsent drafts are saved as you go.",
                  { shortcut: search },
                )
              : gt(
                  "Use Search to find a thread by title or message. Unsent drafts are saved as you go.",
                )}
          </p>
          <details>
            <summary className="cursor-pointer font-medium">
              <T>Change direction or finish a thread</T>
            </summary>
            <p className="mt-2">
              <T>
                Edit from here removes later replies when you resend. Fork from a reply to keep both
                paths. Settle marks work done and keeps it searchable. You can leave a note without
                sending it. Archive hides the thread from the active list. Delete removes it.
              </T>
            </p>
            {undo ? (
              <p className="mt-2">
                {gt(
                  "Just settled by mistake? Click outside the editor and press {shortcut} to undo.",
                  { shortcut: undo },
                )}
              </p>
            ) : null}
          </details>
          <details>
            <summary className="cursor-pointer font-medium">
              <T>Choose a model or adjust thinking time</T>
            </summary>
            <p className="mt-2">
              <T>
                Auto beside the model adjusts thinking time for each question. Change the level for
                a faster or more thorough reply. Switching models can pass along a summary that
                leaves out details. Repeat anything essential.
              </T>
            </p>
          </details>
          <details>
            <summary className="cursor-pointer font-medium">
              <T>Attach a screenshot or fix a name</T>
            </summary>
            <p className="mt-2">
              <T>
                Paste each screenshot beside the sentence it explains. To circle a detail on Mac,
                use Markup in Preview before pasting.
              </T>
            </p>
            <p className="mt-2">
              <T>
                For dictation, add a name in Settings → Voice → Dictionary. Choose Alias and save
                the spelling that keeps coming up instead. This applies on this device.
              </T>
            </p>
          </details>
          <details>
            <summary className="cursor-pointer font-medium">
              <T>Accounts, files and project rules</T>
            </summary>
            <p className="mt-2">
              <T>
                A project may have shared instructions for everyone working in its folder. Say “Just
                for this conversation” for a one-off preference. If you want to review a plan, ask
                “What would you change? Leave my files alone for now.”
              </T>
            </p>
            <p className="mt-2">
              <T>
                Manage the board connection in Settings → Asana. Use Settings → Slub account to
                connect your iPhone. Neither is required to chat.
              </T>
            </p>
          </details>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onContinue}>
          <T>Continue a Claude chat</T>
        </Button>
        <DialogClose render={<Button />}>
          <T>Got it</T>
        </DialogClose>
      </DialogFooter>
    </>
  );
}

function ContinueClaude({ onClose }: { onClose: () => void }) {
  const gt = useGT();
  const primary = usePrimaryEnvironmentId();
  const { openScratchProject, scratchEnvironmentId } = useScratchProject();
  const environmentId = scratchEnvironmentId(primary);
  const newThread = useNewThreadHandler();
  const [text, setText] = useState("");
  const [chats, setChats] = useState<ClaudeChat[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const tooBig =
    text.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS ||
    handoffDraft(text).length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
  const read = async (file: File) => {
    setError("");
    setBusy(true);
    setChats([]);
    setQuery("");
    try {
      if (file.size > 64 * 1024 * 1024) {
        setError(gt("This file is over 64 MB. Paste a summary of one chat instead."));
        return;
      }
      const parsed = readClaudeChats(await file.text());
      if (!parsed.length) throw new Error();
      setChats(parsed);
    } catch {
      setError(
        gt(
          "No readable chats found. Unzip your Claude export and choose conversations.json, or paste a summary.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const start = async () => {
    if (!environmentId || busy || !text.trim() || tooBig) return;
    setBusy(true);
    setError("");
    try {
      const project = await openScratchProject(environmentId);
      if (!project) throw new Error();
      const prompt = handoffDraft(text);
      const draft = await newThread(scopeProjectRef(project.environmentId, project.id), { prompt });
      if (
        !draft ||
        useComposerDraftStore.getState().getComposerDraft(draft.draftId)?.prompt !== prompt
      )
        throw new Error();
      chooseProjectForDraft(draft.draftId, { kind: "none" });
      onClose();
    } catch {
      setError(
        gt(
          "Couldn’t open a new draft. Your text is still here. Check your connection and try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const term = query.trim().toLowerCase();
  const matches = chats.filter(
    (chat) =>
      !term || chat.title.toLowerCase().includes(term) || chat.text.toLowerCase().includes(term),
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Continue a Claude chat</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Search finds imported Claude Code threads. Claude.ai chats stay in Claude. Your sign-in
            and connections like Asana are managed separately.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-3 text-sm">
          <p>
            <T>
              Ask Claude for a summary of your goal, decisions and next steps. Paste it here, or
              choose a chat from an unzipped export.
            </T>
          </p>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void read(file);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            <T>Choose conversations.json</T>
          </Button>
          {chats.length > 0 ? (
            <>
              <Input
                type="search"
                aria-label={gt("Search exported chats")}
                placeholder={gt("Search exported chats")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="max-h-32 overflow-y-auto">
                {matches.slice(0, 50).map((chat) => (
                  <button
                    key={chat.position}
                    type="button"
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted"
                    onClick={() => {
                      setText(chat.text);
                      setChats([]);
                      setError("");
                    }}
                  >
                    <span className="min-w-0 wrap-anywhere">{chat.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{chat.date}</span>
                  </button>
                ))}
                {!matches.length ? <T>No matching chat. Try a different word.</T> : null}
                {matches.length > 50 ? (
                  <T>Showing the first 50. Search to narrow the list.</T>
                ) : null}
              </div>
            </>
          ) : null}
          <Textarea
            rows={5}
            aria-label={gt("Chat text or summary")}
            placeholder={gt("Paste a summary or chat text")}
            value={text}
            disabled={busy}
            onChange={(event) => {
              setText(event.target.value);
              setError("");
            }}
          />
          <p className="text-xs text-muted-foreground">
            <T>
              The export stays on this device. Only the text above goes into a saved draft. Review
              it before you send it to your assistant. Files and tools don’t carry over.
            </T>
          </p>
          {error || tooBig || !environmentId ? (
            <p role="alert" className="text-destructive">
              {error ||
                (tooBig
                  ? gt("This chat is too long. Keep the key parts or paste a summary.")
                  : gt("Connect to a computer that supports starting without a project."))}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" disabled={busy} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button
          disabled={busy || !environmentId || !text.trim() || tooBig}
          onClick={() => void start()}
        >
          <T>Review in new draft</T>
        </Button>
      </DialogFooter>
    </>
  );
}
