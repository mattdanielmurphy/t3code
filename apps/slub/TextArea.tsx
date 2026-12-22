import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  use,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import {
  collapseExpandedComposerCursor,
  composerRequiresModifier,
  replaceTextRange,
} from "~/composer-logic";
import type { ComposerDraftContextRecords } from "~/components/composerContextPresentation";
import { useClientSettings } from "~/hooks/useSettings";
import { FileMetadataThreadContext } from "~/hooks/FileMetadataThreadProvider";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { useDictationShortcut } from "~/speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { TextFieldSpeechControls } from "~/speech/useTextFieldSpeech";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useComposerAnswerMenu, type ComposerAnswerMenuSource } from "./ComposerAnswerMenu";
import {
  BASIC_SLASH_COMMANDS,
  slashCommandsFor,
  type TextAreaAdapter,
  type TextAreaMode,
} from "./hudkit/hudTextArea";

const noContext = new Map();
const noSkills: [] = [];
const subscribeKeybindings = (listener: () => void) =>
  appAtomRegistry.subscribe(primaryServerKeybindingsAtom, listener);
const readKeybindings = () => appAtomRegistry.get(primaryServerKeybindingsAtom);

export type SlubTextAreaHandle = {
  focus: () => void;
  cancelDictation: () => void;
  /** Settles dictation first (if any), then hands over the final text. */
  submitAfterDictation: (settle: (text: string) => void) => void;
  /** True while dictation holds the field (recording or transcribing). */
  dictationBlocksSubmission: () => boolean;
};

/** Let buttons and keyboard shortcuts submit the same updated draft, even during dictation. */
export function useTextAreaSubmit(onSubmit: (text: string) => void) {
  const handleRef = useRef<SlubTextAreaHandle>(null);
  return { handleRef, submit: () => handleRef.current?.submitAfterDictation(onSubmit) };
}

export type SlubTextAreaDictation = {
  preparing: boolean;
  blocksSubmission: boolean;
};

/**
 * The one field for anything a person writes in Slub (answers, selection and paragraph comments):
 * the composer's own editor plus HUD Kit's text area rules. App powers (@ files, $ skills, the
 * provider's / commands) come in through `menus` and `adapters`.
 */
export function SlubTextArea({
  value,
  onChange,
  ariaLabel,
  placeholder,
  disabled,
  autoFocus = false,
  environmentId,
  projectId,
  ownerKey,
  dictationFocus,
  maxLength: limit,
  lengthOverhead,
  predictionHistory,
  onPasteImages,
  contextRecords = noContext,
  onSubmit,
  enter = "send-setting",
  onCancel,
  menus,
  adapters,
  defaultMode = "prose",
  handleRef,
  editorRef: outerEditorRef,
  editorTestId = "question-answer-editor",
  variant = "inline",
  renderFooter,
  limitMessage,
  invalid = false,
  onVoiceSetupOpenChange,
  className,
}: {
  value: string;
  onChange: (text: string) => void;
  ariaLabel: string;
  placeholder: string;
  disabled: boolean;
  autoFocus?: boolean;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  /** Names this field's dictation session; stable for the life of the text. */
  ownerKey: string;
  dictationFocus?: (() => readonly string[]) | undefined;
  maxLength?: number | undefined;
  /** Serialized editor metadata that does not count toward the field's text limit. */
  lengthOverhead?: ((text: string) => number) | undefined;
  /** The thread's recent wording. Without it the field offers no predictions or prose fixes. */
  predictionHistory?: (() => string) | undefined;
  contextRecords?: ComposerDraftContextRecords | undefined;
  onPasteImages?: ((files: File[]) => void) | undefined;
  /**
   * Enter (or ⌘/Ctrl+Enter, `modifier` true). Defaults to submitting the surrounding form, or the
   * thread's composer when the field sits in the thread.
   */
  onSubmit?: ((modifier: boolean) => void) | undefined;
  /** Use "modifier" for Cmd/Ctrl+Enter only, "newline" for fields with an explicit action. */
  enter?: "send-setting" | "submit" | "modifier" | "newline";
  /** Escape, once dictation and menus have had theirs. */
  onCancel?: (() => void) | undefined;
  /** The thread's files, skills and provider commands for the @, $ and / menus. */
  menus?: ComposerAnswerMenuSource | undefined;
  /** App commands added ahead of the basic / commands. */
  adapters?: readonly TextAreaAdapter[] | undefined;
  defaultMode?: TextAreaMode;
  handleRef?: Ref<SlubTextAreaHandle> | undefined;
  editorRef?: RefObject<ComposerPromptEditorHandle | null> | undefined;
  editorTestId?: string;
  /** "inline": one row with the mic beside it. "comment": the field, then mic and `renderFooter`. */
  variant?: "inline" | "comment";
  renderFooter?: ((dictation: SlubTextAreaDictation) => ReactNode) | undefined;
  /** Shown when the text reaches `maxLength`. */
  limitMessage?: string | undefined;
  /** Marks the text invalid without a hard limit (an over-length comment that can still be shortened). */
  invalid?: boolean;
  onVoiceSetupOpenChange?: ((open: boolean) => void) | undefined;
  className?: string | undefined;
}) {
  const gt = useGT();
  const ownEditorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const editorRef = outerEditorRef ?? ownEditorRef;
  useLayoutEffect(() => {
    if (autoFocus) editorRef.current?.focusAtEnd();
  }, [autoFocus, editorRef]);
  const shellRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(value.length);
  const [mode, setMode] = useState<TextAreaMode>(defaultMode);
  // Imported transcripts start as literal text. Switching a draft with existing chips to
  // plain mode must still leave those chips intact.
  const literalText = defaultMode === "plain" && mode !== "prose";
  const richTextEnabled = useClientSettings((settings) => settings.composerRichTextEnabled);
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const softwareKeyboardOpen = useSoftwareKeyboardOpen();
  const maxLength = limit === undefined ? undefined : limit + (lengthOverhead?.(value) ?? 0);
  const atLimit = maxLength !== undefined && value.length >= maxLength;
  const change = (text: string) => {
    if (limit === undefined || text.length <= limit) return onChange(text);
    const end = limit + (lengthOverhead?.(text) ?? 0);
    onChange(text.slice(0, end));
  };

  const thread = use(FileMetadataThreadContext);
  const speech = useEnvironmentSpeechInput({
    environmentId,
    projectId,
    ownerKey: thread ? JSON.stringify([thread.environmentId, thread.threadId, ownerKey]) : ownerKey,
    dictationFocus: mode === "prose" ? (dictationFocus ?? (() => [])) : undefined,
    disabled,
    offerSetup: false,
    inlineDictation: true,
    dictationLimit: maxLength,
    readDraft: () => ({
      text: editorRef.current?.readSnapshot().value ?? value,
      selection: editorRef.current?.readSelectionRange() ?? {
        start: value.length,
        end: value.length,
      },
    }),
    commitDraft: (text, selection) => {
      if (maxLength !== undefined && text.length > maxLength) return;
      if (editorRef.current?.applyDictation?.(text, selection)) return;
      change(text);
      requestAnimationFrame(() =>
        editorRef.current?.focusAt(
          collapseExpandedComposerCursor(text, selection.end, literalText),
        ),
      );
    },
  });
  const dictation = { preparing: speech.preparing, blocksSubmission: speech.blocksSubmission };
  const setupOpen = speech.setup.open;
  useEffect(() => {
    if (!onVoiceSetupOpenChange) return;
    onVoiceSetupOpenChange(setupOpen);
    return () => onVoiceSetupOpenChange(false);
  }, [onVoiceSetupOpenChange, setupOpen]);
  const shortcutLabel = useDictationShortcut({
    keybindings: useSyncExternalStore(subscribeKeybindings, readKeybindings, readKeybindings),
    speech,
    disabled,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: shellRef,
  });
  const localCommands = slashCommandsFor(adapters ?? [], BASIC_SLASH_COMMANDS);
  const menu = useComposerAnswerMenu({
    environmentId,
    source: disabled || speech.freezesEditor ? undefined : menus,
    localCommands: disabled || speech.freezesEditor ? [] : localCommands,
    mode,
    onModeChange: setMode,
    anchor: box,
    focused,
    readSnapshot: () => editorRef.current?.readSnapshot(),
    applyReplacement: (rangeStart, rangeEnd, replacement, caret) => {
      const current = editorRef.current?.readSnapshot().value ?? value;
      const next = replaceTextRange(current, rangeStart, rangeEnd, replacement);
      if (maxLength !== undefined && next.text.length > maxLength) return null;
      const nextCursor = collapseExpandedComposerCursor(
        next.text,
        caret ?? next.cursor,
        literalText,
      );
      setCursor(nextCursor);
      change(next.text);
      requestAnimationFrame(() => editorRef.current?.focusAt(nextCursor));
      return next;
    },
  });
  useImperativeHandle(handleRef, () => ({
    focus: () => editorRef.current?.focusAtEnd(),
    cancelDictation: () => speech.cancel(),
    submitAfterDictation: (settle) => speech.submitAfterDictation(settle),
    dictationBlocksSubmission: () => speech.blocksSubmission && !speech.preparing,
  }));

  const submit = (modifier: boolean) => {
    if (onSubmit) onSubmit(modifier);
    // An answer drawn inside the thread sends with the thread's composer.
    else
      (
        shellRef.current?.closest("form") ??
        document.querySelector<HTMLFormElement>('form[data-chat-composer-form="true"]')
      )?.requestSubmit();
  };
  const frozen = disabled || speech.freezesEditor;
  const speechControls = (
    <TextFieldSpeechControls speech={{ ...speech, shortcutLabel }} disabled={disabled} />
  );
  const modeNote =
    mode === "prose" ? null : (
      <button
        type="button"
        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        data-slub-text-mode={mode}
        aria-label={gt("Typing literally. Turn autocorrect and symbols back on")}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setMode("prose")}
      >
        {mode === "code" ? gt("Code · /prose to undo") : gt("Plain text · /prose to undo")}
      </button>
    );

  const field = (
    <div
      ref={setBox}
      className={cn(
        "relative min-w-40 flex-1 rounded-lg border border-input bg-background px-[calc(--spacing(3)-1px)] py-[calc(--spacing(1)-1px)] text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow not-dark:bg-clip-padding focus-within:border-ring focus-within:ring-[3px] focus-within:ring-inset sm:text-sm dark:bg-input/32",
        mode === "code" && "font-mono",
        (atLimit || invalid) && "border-destructive/36",
        frozen && "opacity-64",
      )}
    >
      <ComposerPromptEditorTiptap
        editorRef={editorRef}
        // Props the Slub overlay adds to the shared editor; the unmodified types lack them.
        {...{
          editorTestId,
          ariaInvalid: atLimit || invalid,
          textMode: mode,
          // Tab picks from an open menu instead of taking the prediction. Plain and code text
          // get no prose fixes.
          predictionHistory:
            frozen || menu.open || mode !== "prose" ? undefined : predictionHistory,
        }}
        suggestionListId={menu.editorProps.suggestionListId}
        activeSuggestionId={menu.editorProps.activeSuggestionId}
        ariaLabel={ariaLabel}
        literalText={literalText}
        richTextEnabled={richTextEnabled && mode === "prose"}
        value={value}
        cursor={cursor}
        contextRecords={contextRecords}
        skills={menus?.skills ?? noSkills}
        disabled={frozen}
        placeholder={placeholder}
        // One line when empty (three for a comment), growing to about ten before it scrolls.
        className={
          variant === "comment"
            ? "min-h-[calc(3lh+--spacing(2))] max-h-[min(calc(10lh+--spacing(2)),25dvh)]"
            : "min-h-[calc(1lh+--spacing(2))] max-h-[calc(10lh+--spacing(2))]"
        }
        onManualEdit={speech.onManualEdit}
        onChange={(text, nextCursor, expandedCursor, adjacent, _contexts, textChanged) => {
          setCursor(nextCursor);
          if (textChanged) change(text);
          menu.onEditorChange(text, expandedCursor, adjacent, textChanged);
        }}
        onCommandKeyDown={(key, event) => {
          if (menu.onKey(key, event)) return true;
          if (event.isComposing || event.keyCode === 229) return false;
          if (key === "Escape" && onCancel) {
            if (speech.state.phase !== "idle") speech.cancel();
            else onCancel();
            return true;
          }
          if (key !== "Enter" || event.repeat || event.shiftKey || event.altKey) return false;
          const modifier = event.metaKey || event.ctrlKey;
          if (enter === "newline" || (enter === "modifier" && !modifier)) return false;
          // Same rule as the thread composer: a touch keyboard's Enter, or Enter when the send
          // setting asks for a modifier, starts a new line.
          if (
            enter === "send-setting" &&
            !modifier &&
            (softwareKeyboardOpen || composerRequiresModifier(sendShortcut, value))
          )
            return false;
          submit(modifier);
          return true;
        }}
        onPaste={(event: ClipboardEvent<HTMLElement>) => {
          if (!onPasteImages || frozen) return;
          const images = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith("image/"),
          );
          if (images.length === 0 || event.clipboardData.getData("text/plain")) return;
          event.preventDefault();
          event.stopPropagation();
          onPasteImages(images);
        }}
      />
    </div>
  );

  return (
    <div
      ref={shellRef}
      data-slub-answer-field
      data-slub-text-area={variant}
      className={cn(
        variant === "comment"
          ? "flex min-w-0 flex-col gap-2"
          : "flex min-w-0 flex-wrap items-end gap-1.5",
        className,
      )}
      // Keep typing out of the thread composer's key handling, but let bound app shortcuts through.
      onKeyDown={(event) => {
        if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
      }}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      {field}
      {menu.menu}
      {variant === "comment" ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {modeNote ? <div className="me-auto">{modeNote}</div> : null}
          {renderFooter?.(dictation)}
          {speechControls}
        </div>
      ) : (
        <>
          {speechControls}
          {modeNote ? <div className="w-full">{modeNote}</div> : null}
        </>
      )}
      {atLimit ? (
        <p role="status" className="w-full text-xs text-destructive">
          {limitMessage ?? gt("Answers can contain up to {count} characters.", { count: limit })}
        </p>
      ) : null}
    </div>
  );
}
