import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type Ref,
} from "react";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import { collapseExpandedComposerCursor, composerRequiresModifier } from "~/composer-logic";
import { useClientSettings } from "~/hooks/useSettings";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { useDictationShortcut } from "~/speech/useDictationShortcut";
import { useEnvironmentSpeechInput } from "~/speech/useEnvironmentSpeechInput";
import { TextFieldSpeechControls } from "~/speech/useTextFieldSpeech";
import { primaryServerKeybindingsAtom } from "~/state/server";

const noContext = new Map();
const noSkills: [] = [];
const subscribeKeybindings = (listener: () => void) =>
  appAtomRegistry.subscribe(primaryServerKeybindingsAtom, listener);
const readKeybindings = () => appAtomRegistry.get(primaryServerKeybindingsAtom);

export type ComposerAnswerFieldHandle = {
  focus: () => void;
  cancelDictation: () => void;
};

/**
 * An answer field built on the thread composer's own editor, so its features arrive here too.
 * Enter follows the composer's send setting and submits the surrounding form. Pasted pictures
 * go to `onPasteImages`, because an answer holds only text.
 */
export function ComposerAnswerField({
  value,
  onChange,
  ariaLabel,
  placeholder,
  disabled,
  environmentId,
  projectId,
  ownerKey,
  maxLength,
  predictionHistory,
  onPasteImages,
  onSubmit,
  handleRef,
  className,
}: {
  value: string;
  onChange: (text: string) => void;
  ariaLabel: string;
  placeholder: string;
  disabled: boolean;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  /** Names this field's dictation session; stable for the life of the answer. */
  ownerKey: string;
  maxLength?: number | undefined;
  /** The thread's recent wording for predictions. Without it the field offers none. */
  predictionHistory?: (() => string) | undefined;
  onPasteImages?: ((files: File[]) => void) | undefined;
  /** Defaults to submitting the form that contains the field. */
  onSubmit?: (() => void) | undefined;
  handleRef?: Ref<ComposerAnswerFieldHandle> | undefined;
  className?: string | undefined;
}) {
  const gt = useGT();
  const editorRef = useRef<ComposerPromptEditorHandle | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(value.length);
  const richTextEnabled = useClientSettings((settings) => settings.composerRichTextEnabled);
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const softwareKeyboardOpen = useSoftwareKeyboardOpen();
  const atLimit = maxLength !== undefined && value.length >= maxLength;
  const change = (text: string) =>
    onChange(maxLength !== undefined && text.length > maxLength ? text.slice(0, maxLength) : text);

  const speech = useEnvironmentSpeechInput({
    environmentId,
    projectId,
    ownerKey,
    disabled,
    offerSetup: false,
    readDraft: () => ({
      text: editorRef.current?.readSnapshot().value ?? value,
      selection: editorRef.current?.readSelectionRange() ?? {
        start: value.length,
        end: value.length,
      },
    }),
    commitDraft: (text, selection) => {
      change(text);
      requestAnimationFrame(() =>
        editorRef.current?.focusAt(collapseExpandedComposerCursor(text, selection.end)),
      );
    },
  });
  const shortcutLabel = useDictationShortcut({
    keybindings: useSyncExternalStore(subscribeKeybindings, readKeybindings, readKeybindings),
    speech,
    disabled,
    terminalOpen: false,
    modelPickerOpen: false,
    targetRef: shellRef,
  });
  useImperativeHandle(handleRef, () => ({
    focus: () => editorRef.current?.focusAtEnd(),
    cancelDictation: () => speech.cancel(),
  }));

  const submit = () => {
    if (onSubmit) onSubmit();
    else shellRef.current?.closest("form")?.requestSubmit();
  };

  return (
    <div
      ref={shellRef}
      data-slub-answer-field
      className={cn("flex min-w-0 flex-wrap items-end gap-1.5", className)}
      // Keep typing out of the thread composer's key handling, but let bound app shortcuts through.
      onKeyDown={(event) => {
        if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
      }}
    >
      <div
        className={cn(
          "relative min-w-40 flex-1 rounded-lg border border-input bg-background px-[calc(--spacing(3)-1px)] py-[calc(--spacing(1)-1px)] text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow not-dark:bg-clip-padding focus-within:border-ring focus-within:ring-[3px] focus-within:ring-inset sm:text-sm dark:bg-input/32",
          atLimit && "border-destructive/36",
          (disabled || speech.freezesEditor) && "opacity-64",
        )}
      >
        <ComposerPromptEditorTiptap
          editorRef={editorRef}
          // Props the Slub overlay adds to the shared editor; the unmodified types lack them.
          {...{
            editorTestId: "question-answer-editor",
            ariaInvalid: atLimit,
            predictionHistory: disabled || speech.freezesEditor ? undefined : predictionHistory,
          }}
          ariaLabel={ariaLabel}
          richTextEnabled={richTextEnabled}
          value={value}
          cursor={cursor}
          contextRecords={noContext}
          skills={noSkills}
          disabled={disabled || speech.freezesEditor}
          placeholder={placeholder}
          // One line when empty, growing to about ten before it scrolls.
          className="min-h-[calc(1lh+--spacing(2))] max-h-[calc(10lh+--spacing(2))]"
          onChange={(text, nextCursor, _expanded, _adjacent, _contexts, textChanged) => {
            setCursor(nextCursor);
            if (textChanged) change(text);
          }}
          onCommandKeyDown={(key, event) => {
            if (
              key !== "Enter" ||
              event.isComposing ||
              event.keyCode === 229 ||
              event.repeat ||
              event.shiftKey ||
              event.altKey
            )
              return false;
            const modifier = event.metaKey || event.ctrlKey;
            // Same rule as the thread composer: a touch keyboard's Enter, or Enter when the send
            // setting asks for a modifier, starts a new line.
            if (
              !modifier &&
              (softwareKeyboardOpen || composerRequiresModifier(sendShortcut, value))
            )
              return false;
            submit();
            return true;
          }}
          onPaste={(event: ClipboardEvent<HTMLElement>) => {
            if (!onPasteImages || disabled || speech.freezesEditor) return;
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
      <TextFieldSpeechControls speech={{ ...speech, shortcutLabel }} disabled={disabled} />
      {atLimit ? (
        <p role="status" className="w-full text-xs text-destructive">
          {gt("Answers can contain up to {count} characters.", { count: maxLength })}
        </p>
      ) : null}
    </div>
  );
}
