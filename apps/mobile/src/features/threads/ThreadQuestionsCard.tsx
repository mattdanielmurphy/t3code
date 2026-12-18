import {
  questionHasAnswer,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import { skippedQuestionAnswer } from "@t3tools/client-runtime/composer-question-hold";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";

/**
 * The questions an agent asked, shown inside the agent message that asked them (not a separate
 * card or reply box). Each answer collects into the thread's pending reply; the composer's Send
 * carries every answer, reaction and typed message at once.
 */
export function ThreadQuestionsCard(props: {
  readonly questions: readonly ThreadQuestion[];
  readonly answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  readonly canOperateThread: boolean;
  readonly sending: boolean;
  readonly held: boolean;
  readonly onChange: (answer: ThreadQuestionAnswer) => void;
  /** Sends the whole pending reply, as the composer's Send does (a hardware Return can use it). */
  readonly onSend: () => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
}) {
  const gt = useGT();
  const focusedRef = useRef(false);
  const releaseFocus = useEffectEvent(() => {
    if (focusedRef.current) props.onInputFocusChange?.(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases native keyboard ownership when the answered card unmounts
  useEffect(() => () => releaseFocus(), []);
  const disabled = !props.canOperateThread || props.sending;
  const requiredUnanswered = props.questions.some(
    (question) => question.required && !questionHasAnswer(props.answers[question.id]),
  );
  return (
    <View
      accessibilityLabel={gt("Questions from the agent")}
      className={cn("mt-3 gap-5 border-l-2 pl-3", props.held ? "border-primary" : "border-border")}
    >
      {props.questions.map((question) => {
        const answer = props.answers[question.id] ?? {
          questionId: question.id,
          selections: [],
          text: "",
          skipped: false,
        };
        return (
          <View key={question.id} className="gap-2.5">
            <Text className="font-t3-bold text-base text-foreground">{question.text}</Text>
            {question.required ? (
              <Text className="text-xs text-foreground-muted">{gt("Required")}</Text>
            ) : null}
            {question.options?.map((option) => {
              const selected = answer.selections.includes(option.label);
              return (
                <Pressable
                  key={option.label}
                  accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                  accessibilityLabel={option.label}
                  accessibilityState={{ checked: selected, disabled }}
                  disabled={disabled}
                  className={cn(
                    "min-h-12 flex-row items-center gap-3 rounded-2xl border px-3.5 py-3 active:opacity-70",
                    selected ? "border-primary bg-primary/10" : "border-border bg-input",
                    disabled && "opacity-60",
                  )}
                  onPress={() =>
                    props.onChange({
                      ...answer,
                      skipped: false,
                      selections: selected
                        ? answer.selections.filter((value) => value !== option.label)
                        : question.multiSelect
                          ? [...answer.selections, option.label]
                          : [option.label],
                    })
                  }
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="font-t3-bold text-sm text-foreground">{option.label}</Text>
                    {option.description ? (
                      <Text className="text-sm leading-5 text-foreground-muted">
                        {option.description}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? (
                    <SymbolView name="checkmark" size={16} tintColorClassName="accent-primary" />
                  ) : null}
                </Pressable>
              );
            })}
            <AppTextInput
              accessibilityLabel={gt("Other answer for {question}", { question: question.text })}
              placeholder={gt("Other")}
              value={answer.text}
              maxLength={4000}
              multiline
              editable={!disabled}
              onFocus={() => {
                focusedRef.current = true;
                props.onInputFocusChange?.(true);
              }}
              onBlur={() => {
                focusedRef.current = false;
                props.onInputFocusChange?.(false);
              }}
              onChangeText={(text) => props.onChange({ ...answer, text, skipped: false })}
            />
            {!question.required ? (
              <Button
                label={answer.skipped ? gt("Skipped") : gt("Skip")}
                icon={answer.skipped ? "checkmark" : undefined}
                tone={answer.skipped ? "secondary" : "text"}
                size="compact"
                disabled={disabled}
                onPress={() =>
                  props.onChange(
                    answer.skipped
                      ? { ...answer, skipped: false }
                      : skippedQuestionAnswer(question),
                  )
                }
              />
            ) : null}
          </View>
        );
      })}
      {props.held ? (
        <Text accessibilityRole="alert" className="text-sm text-foreground-secondary">
          {requiredUnanswered
            ? gt("Answer the required questions before sending.")
            : gt("Answer the open questions, or tap Send again to skip the optional ones.")}
        </Text>
      ) : null}
      {!props.canOperateThread ? (
        <Text className="text-xs text-foreground-muted">
          {gt("This connection cannot submit answers.")}
        </Text>
      ) : null}
    </View>
  );
}
