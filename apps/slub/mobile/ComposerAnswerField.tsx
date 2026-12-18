import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Platform, View } from "react-native";

import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../components/ComposerEditor";
import { useComposerTextStyle } from "../components/ComposerSurface";
import { useComposerTextRole } from "../features/settings/appearance/useScaledTextRole";
import {
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../features/voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../features/voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../features/voice-input/voiceInputPresentation";
import { cn } from "../lib/cn";
import type { ThreadFeedEntry } from "../lib/threadActivity";
import { answerFieldHeight, answerFieldInset, clampAnswer } from "./answerField";
import { inlinePrediction, predictionHistory, sentWord } from "./inlinePrediction";

export type ComposerAnswerFieldHandle = {
  focus: () => void;
  cancelDictation: () => void;
};

/**
 * An answer field on the thread composer's native editor, so its typing arrives here too: inline
 * predictions, pairing, typing fixes, italics and Markdown styling. It grows to four lines and
 * then scrolls, keeps Slub dictation, and a hardware Return submits like the composer's.
 */
export function ComposerAnswerField(props: {
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly placeholder: string;
  readonly disabled: boolean;
  /** Names this field's dictation and prediction state; stable for the life of the answer. */
  readonly ownerKey: string;
  /** What dictation says it is writing into. */
  readonly dictationLabel: string;
  readonly maxLength?: number | undefined;
  /** The thread's feed, so predictions can reuse your earlier wording. */
  readonly predictionEntries?: readonly ThreadFeedEntry[] | undefined;
  readonly submitTitle?: string | undefined;
  /** A hardware keyboard's Return, under the composer's send setting. A touch keyboard adds a line. */
  readonly onSubmit?: (() => void) | undefined;
  readonly onFocusChange?: ((focused: boolean) => void) | undefined;
  readonly handleRef?: Ref<ComposerAnswerFieldHandle> | undefined;
}) {
  const editorRef = useRef<ComposerEditorHandle>(null);
  // Dictation finishes after the render that started it, when this render's props are stale.
  const latest = useRef(props);
  // oxlint-disable-next-line react/refs -- dictation commits into the current answer, not the one captured when it started
  latest.current = props;
  const [selection, setSelection] = useState<ComposerEditorSelection>(() => ({
    start: props.value.length,
    end: props.value.length,
  }));
  const [contentHeight, setContentHeight] = useState(0);
  const [focused, setFocused] = useState(false);
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const change = (text: string) => latest.current.onChange(clampAnswer(text, props.maxLength));
  const voice = useVoiceInputController({
    ownerKey: props.ownerKey,
    label: props.dictationLabel,
    readDraftMessage: () => latest.current.value,
    selection,
    disabled: props.disabled,
    onChangeDraftMessage: change,
    onChangeSelection: setSelection,
  });
  const presentation = resolveVoiceComposerPresentation(voice.state, voice.elapsedSeconds);
  const dictating = presentation.statusKind === "active";
  const locked = props.disabled || voice.freezesEditor;
  useImperativeHandle(props.handleRef, () => ({
    focus: () => editorRef.current?.focus(),
    cancelDictation: () => {
      if (voice.state.phase !== "idle") voice.cancel();
    },
  }));

  const history = predictionHistory(props.predictionEntries ?? []);
  const inset = answerFieldInset(bodyText.lineHeight);
  const submit = async () => {
    // A hardware Return can overtake the last native text change.
    await editorRef.current?.flushPendingInput();
    if (!latest.current.disabled && !voice.blocksSubmission) latest.current.onSubmit?.();
  };

  return (
    <View className="gap-2">
      <ComposerDictationError state={voice.state} onDismiss={voice.cancel} onRetry={voice.retry} />
      <View
        className={cn(
          "flex-row items-end rounded-2xl border bg-input pl-3.5 pr-1",
          focused ? "border-focus" : "border-input-border",
          props.disabled && "opacity-60",
        )}
      >
        <View
          className="min-w-0 flex-1"
          style={{ height: answerFieldHeight(contentHeight, bodyText.lineHeight) }}
        >
          <ComposerEditor
            ref={editorRef}
            multiline
            value={props.value}
            selection={selection}
            editable={!props.disabled}
            readOnly={voice.freezesEditor}
            placeholder={props.placeholder}
            contentInsetVertical={inset}
            textStyle={textStyle}
            style={{ flex: 1 }}
            {...(Platform.OS === "ios"
              ? {
                  predictionScope: props.ownerKey,
                  literalWord: sentWord(props.value, history),
                  prediction:
                    focused && !locked && !dictating
                      ? inlinePrediction(props.value, history)
                      : null,
                }
              : {})}
            onChangeText={(text) => {
              if (!locked) change(text);
            }}
            onSelectionChange={setSelection}
            onContentSizeChange={(size) => setContentHeight(size.height)}
            onFocus={() => {
              setFocused(true);
              props.onFocusChange?.(true);
            }}
            onBlur={() => {
              setFocused(false);
              props.onFocusChange?.(false);
            }}
            submitTitle={props.submitTitle}
            onSubmit={props.onSubmit ? () => void submit() : undefined}
          />
        </View>
        {!dictating ? (
          <View className="mb-1">
            <ComposerDictationStartAction
              state={voice.state}
              isAvailable={voice.isAvailable}
              disabled={locked}
              onStart={voice.start}
              onCancel={voice.cancel}
            />
          </View>
        ) : null}
      </View>
      {dictating ? (
        <ComposerDictationToolbar showsDictation>
          <View className="h-11 flex-row items-center">
            <ComposerDictationCancelAction presentation={presentation} onCancel={voice.cancel} />
            <ComposerDictationStatus
              audioLevels={voice.audioLevels}
              elapsedSeconds={voice.elapsedSeconds}
              liveTranscript={voice.liveTranscript}
              phase={voice.state.phase}
              presentation={presentation}
            />
            <ComposerDictationPrimaryAction
              state={voice.state}
              presentation={presentation}
              isAvailable={voice.isAvailable}
              disabled={props.disabled}
              onStart={voice.start}
              onConfirm={voice.stop}
              onCancel={voice.cancel}
            />
          </View>
        </ComposerDictationToolbar>
      ) : null}
    </View>
  );
}
