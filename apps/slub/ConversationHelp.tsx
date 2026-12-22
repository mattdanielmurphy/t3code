import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AudioLinesIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderKeyIcon,
  FolderOpenIcon,
  GitForkIcon,
  ImagePlusIcon,
  type LucideIcon,
  MessagesSquareIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  SplitIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../web/src/components/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "../web/src/components/ui/collapsible";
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
import { Kbd } from "../web/src/components/ui/kbd";
import { useComposerDraftStore, type DraftId } from "../web/src/composerDraftStore";
import { useNewThreadHandler } from "../web/src/hooks/useHandleNewThread";
import { useMediaQuery } from "../web/src/hooks/useMediaQuery";
import { useScratchProject } from "../web/src/hooks/useScratchProject";
import { shortcutLabelForCommand } from "../web/src/keybindings";
import { usePrimaryEnvironmentId } from "../web/src/state/environments";
import { primaryServerKeybindingsAtom } from "../web/src/state/server";
import { SlubTextArea, useTextAreaSubmit } from "./TextArea";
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
      <DialogPopup className={topic === "start" ? "sm:max-w-[44rem]" : undefined}>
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

function GuideSection({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible className="border-t">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-3 rounded-md py-2 text-start text-base font-semibold hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring">
        <Icon aria-hidden className="size-5 shrink-0 text-primary" />
        <span className="flex-1">{title}</span>
        <ChevronDownIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <dl className="space-y-2.5 pt-0.5 pb-3 text-sm sm:space-y-1.5 sm:ps-8">{children}</dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function GuideTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-[7rem_1fr] sm:gap-3">
      <dt className="font-medium">{label}</dt>
      <dd className="text-pretty text-foreground/80">{children}</dd>
    </div>
  );
}

function QuickStart({ onContinue }: { onContinue: () => void }) {
  const gt = useGT();
  const bindings = appAtomRegistry.get(primaryServerKeybindingsAtom);
  const search = shortcutLabelForCommand(bindings, "commandPalette.toggle");
  const undo = shortcutLabelForCommand(bindings, "thread.undo");
  const wide = useMediaQuery("md");
  const example = (
    <p className="flex w-fit shrink-0 items-center gap-2.5 rounded-2xl bg-message px-3.5 py-2 text-pretty font-medium text-message-foreground md:max-w-[53%]">
      <AudioLinesIcon aria-hidden className="size-5 shrink-0" />
      <T>“Help me plan a recording session.”</T>
    </p>
  );
  return (
    <>
      <DialogHeader className="flex-row items-center justify-between gap-5 pe-12 pt-4">
        <div className="space-y-1">
          <DialogTitle className="tracking-tight sm:text-2xl">
            <T>Start with one question</T>
          </DialogTitle>
          <DialogDescription className="text-balance">
            <T>A thread is a conversation. Type or dictate your first message.</T>
          </DialogDescription>
        </div>
        {wide && example}
      </DialogHeader>
      <DialogPanel className="space-y-3 pb-1">
        {!wide && example}
        <ul className="space-y-2 text-sm text-foreground/80 [&_strong]:font-medium [&_strong]:text-foreground">
          <li className="flex gap-3">
            <FolderOpenIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>
              <T>
                Pick a project to work in its folder. Choose{" "}
                <strong className="whitespace-nowrap">Auto → No project</strong> to stay here.
              </T>
            </span>
          </li>
          <li className="flex gap-3">
            <SplitIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>
              <T>
                Type <Kbd className="text-foreground">#</Kbd> and the first letter of a project to
                send just that part separately.
              </T>
            </span>
          </li>
          <li className="flex gap-3">
            <SearchIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>
              <T>
                <strong>Search</strong>{" "}
                {search && (
                  <Kbd className="text-foreground">
                    <Var>{search}</Var>
                  </Kbd>
                )}{" "}
                finds threads by title or message. Drafts save as you type.
              </T>
            </span>
          </li>
        </ul>
        <div>
          <GuideSection icon={GitForkIcon} title={<T>Change direction or finish a thread</T>}>
            <GuideTip label={gt("Edit from here")}>
              <T>Resending your message removes later replies.</T>
            </GuideTip>
            <GuideTip label={gt("Fork")}>
              <T>Start a new thread from a reply to keep both paths.</T>
            </GuideTip>
            <GuideTip label={gt("Settle")}>
              <T>Finish a thread and keep it searchable. You can leave an unsent note.</T>
            </GuideTip>
            {undo ? (
              <GuideTip label={gt("Undo settle")}>
                <T>
                  Click outside the editor, then press{" "}
                  <Kbd className="text-foreground">
                    <Var>{undo}</Var>
                  </Kbd>
                  .
                </T>
              </GuideTip>
            ) : null}
            <GuideTip label={gt("Archive")}>
              <T>Hide the thread from the active list.</T>
            </GuideTip>
            <GuideTip label={gt("Delete")}>
              <T>Remove the thread.</T>
            </GuideTip>
          </GuideSection>
          <GuideSection
            icon={SlidersHorizontalIcon}
            title={<T>Choose a model or adjust thinking time</T>}
          >
            <GuideTip label={gt("Thinking time")}>
              <T>Set speed or depth beside the model. Auto adapts to each question.</T>
            </GuideTip>
            <GuideTip label={gt("Switch models")}>
              <T>A new model may get only a summary. Repeat essential details.</T>
            </GuideTip>
          </GuideSection>
          <GuideSection icon={ImagePlusIcon} title={<T>Attach a screenshot or fix a name</T>}>
            <GuideTip label={gt("Screenshots")}>
              <T>
                Paste each image beside the sentence it explains. On Mac, circle details with Markup
                in Preview before pasting.
              </T>
            </GuideTip>
            <GuideTip label={gt("Dictation")}>
              <T>
                Add the name in Settings → Voice → Dictionary. Choose Alias and save the spelling
                you keep getting. This applies only on this device.
              </T>
            </GuideTip>
          </GuideSection>
          <GuideSection icon={FolderKeyIcon} title={<T>Accounts, files and project rules</T>}>
            <GuideTip label={gt("Project rules")}>
              <T>
                Everyone in a project folder may share instructions. For a one-time preference, say
                “Just for this conversation.”
              </T>
            </GuideTip>
            <GuideTip label={gt("Review first")}>
              <T>Ask “What would you change? Leave my files alone for now.”</T>
            </GuideTip>
            <GuideTip label={gt("Accounts")}>
              <T>
                Connect your board in Settings → Asana or your iPhone in Settings → Slub account.
                Both are optional for chat.
              </T>
            </GuideTip>
          </GuideSection>
        </div>
      </DialogPanel>
      <DialogFooter className="flex-row flex-wrap justify-end py-3 max-sm:px-4 max-[22rem]:flex-col-reverse">
        <Button size="multiline" variant="outline" onClick={onContinue}>
          <MessagesSquareIcon aria-hidden />
          <T>Continue a Claude chat</T>
        </Button>
        <DialogClose render={<Button />}>
          <CheckIcon aria-hidden />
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
  const exceedsLimit = (value: string) =>
    value.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS ||
    handoffDraft(value).length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
  const tooBig = exceedsLimit(text);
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
  const { handleRef, submit: start } = useTextAreaSubmit(async (final) => {
    if (!environmentId || busy || !final.trim() || exceedsLimit(final)) return;
    setBusy(true);
    setError("");
    try {
      const project = await openScratchProject(environmentId);
      if (!project) throw new Error();
      const prompt = handoffDraft(final);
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
  });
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
          <SlubTextArea
            variant="comment"
            editorTestId="chat-handoff"
            ariaLabel={gt("Chat text or summary")}
            placeholder={gt("Paste a summary or chat text")}
            environmentId={
              environmentId ?? primary ?? EnvironmentId.make(PRIMARY_LOCAL_ENVIRONMENT_ID)
            }
            ownerKey="chat-handoff"
            defaultMode="plain"
            enter="newline"
            onCancel={onClose}
            handleRef={handleRef}
            value={text}
            invalid={tooBig}
            disabled={busy}
            onChange={(next) => {
              setText(next);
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
        <Button disabled={busy || !environmentId || !text.trim() || tooBig} onClick={start}>
          <T>Review in new draft</T>
        </Button>
      </DialogFooter>
    </>
  );
}
