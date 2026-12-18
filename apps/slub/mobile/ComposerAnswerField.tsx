import type { LegendListRef } from "@legendapp/list/react-native";
import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import { Keyboard, Platform, View, type ViewInstance } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../components/ComposerEditor";
import { useComposerTextStyle } from "../components/ComposerSurface";
import { useBarOverlap } from "../components/ui/useBarInset";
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
import {
  answerFieldHeight,
  answerFieldInset,
  answerRevealScroll,
  clampAnswer,
} from "./answerField";
import { inlinePrediction, predictionHistory, sentWord } from "./inlinePrediction";

export type ComposerAnswerFieldHandle = {
  focus: () => void;
  cancelDictation: () => void;
};

/** The thread feed the field sits in, with what the feed list is told covers its end. */
export type AnswerFieldFeed = {
  readonly listRef: RefObject<LegendListRef | null>;
  /** The composer and gaps over the feed's end, beside the keyboard. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  /** The part of the keyboard the composer's own bottom padding already covers. */
  readonly keyboardOffset: number;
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
  /** Scrolled so the focused field stays between the header and the keyboard as it grows. */
  readonly feed?: AnswerFieldFeed | undefined;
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
  const boxRef = useRef<ViewInstance>(null);
  const boxHeight = useRef(0);
  const barOverlap = useBarOverlap();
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

  // The feed only follows the bottom on its own, so a field tapped higher up stays behind the
  // keyboard and a tall card's first field slides under the header.
  const reveal = () => {
    const feed = latest.current.feed;
    const list = feed?.listRef.current;
    const box = boxRef.current;
    if (!feed || !list || !box) return;
    box.measureInWindow((_x, top, _width, height) => {
      const scrollView: ViewInstance | null = list.getNativeScrollRef();
      scrollView?.measureInWindow((_listX, listTop, _listWidth, listHeight) => {
        const keyboard = Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0;
        const covered =
          Math.max(0, keyboard - feed.keyboardOffset) + feed.contentInsetEndAdjustment.get();
        const scroll = answerRevealScroll(
          { top, bottom: top + height },
          { top: Math.max(listTop, barOverlap), bottom: listTop + listHeight - covered },
        );
        if (scroll === 0) return;
        void list
          .scrollToOffset({ offset: list.getState().scroll + scroll, animated: true })
          .catch(() => {});
      });
    });
  };
  useEffect(() => {
    if (!focused) return;
    const opened = Keyboard.addListener("keyboardDidShow", () => reveal());
    // Moving between answers keeps the keyboard up, so no show event comes.
    const frame = Keyboard.isVisible() ? requestAnimationFrame(() => reveal()) : null;
    return () => {
      opened.remove();
      if (frame !== null) cancelAnimationFrame(frame);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reveal reads the latest props and layout when it runs
  }, [focused]);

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
        ref={boxRef}
        onLayout={(event) => {
          const { height } = event.nativeEvent.layout;
          if (height === boxHeight.current) return;
          boxHeight.current = height;
          if (focused) reveal();
        }}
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
