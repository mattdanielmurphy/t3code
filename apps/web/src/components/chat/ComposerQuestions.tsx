import {
  questionHasAnswer,
  type EnvironmentId,
  type ProjectId,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef } from "react";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CheckboxMark } from "../ui/checkbox";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";

// Option descriptions carry the context a choice needs, so they open faster than the app default.
const OPTION_DESCRIPTION_DELAY_MS = 150;

export function ComposerQuestions({
  questions,
  answers,
  disabled,
  held,
  environmentId,
  projectId,
  onChange,
  onSendAnyway,
}: {
  questions: readonly ThreadQuestion[];
  answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  disabled: boolean;
  held: boolean;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  onChange: (answer: ThreadQuestionAnswer) => void;
  onSendAnyway: () => void;
}) {
  const gt = useGT();
  const unanswered = questions.filter((question) => !questionHasAnswer(answers[question.id]));
  const required = unanswered.some((question) => question.required);
  if (!questions.length) return null;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="info">
        <div data-composer-questions>
          <div className="max-h-64 space-y-3 overflow-y-auto px-3 py-2">
            {questions.map((question) => {
              const answer = answers[question.id] ?? {
                questionId: question.id,
                selections: [],
                text: "",
                skipped: false,
              };
              return (
                <QuestionFieldset
                  key={question.id}
                  question={question}
                  answer={answer}
                  disabled={disabled}
                  environmentId={environmentId}
                  projectId={projectId}
                  onChange={onChange}
                />
              );
            })}
          </div>
          {held && unanswered.length > 0 && (
            <div
              role="status"
              className="space-y-1 border-t px-3 py-2 text-sm text-muted-foreground"
            >
              <p>
                {gt(
                  "{count, plural, one {{count} question unanswered} other {{count} questions unanswered}}",
                  { count: unanswered.length },
                )}
              </p>
              {required ? (
                <p>
                  {gt(
                    "Answer required questions before sending. The agent needs these decisions to continue.",
                  )}
                </p>
              ) : (
                <p>{gt("Press Enter again to send anyway.")}</p>
              )}
              <div className="flex gap-2">
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={(event) => {
                    const fields = event.currentTarget
                      .closest("[data-composer-questions]")
                      ?.querySelectorAll("fieldset");
                    const first = [...(fields ?? [])].find(
                      (field) => field.dataset.questionId === unanswered[0]?.id,
                    );
                    first
                      ?.querySelector<HTMLElement>("button[data-question-option], input")
                      ?.focus();
                  }}
                >
                  {gt("Answer")}
                </Button>
                {!required && (
                  <Button size="xs" variant="ghost" disabled={disabled} onClick={onSendAnyway}>
                    {gt("Send anyway")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function QuestionFieldset({
  question,
  answer,
  disabled,
  environmentId,
  projectId,
  onChange,
}: {
  question: ThreadQuestion;
  answer: ThreadQuestionAnswer;
  disabled: boolean;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  onChange: (answer: ThreadQuestionAnswer) => void;
}) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const speech = useTextFieldSpeech({
    environmentId,
    projectId,
    ownerKey: JSON.stringify(["thread-question", environmentId, question.id]),
    text: answer.text,
    textareaRef: inputRef,
    onTextChange: (text) => onChange({ ...answer, text, skipped: false }),
    disabled,
  });
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-1.5" data-question-id={question.id}>
      <legend className="text-sm font-medium text-foreground">
        {question.text}{" "}
        {question.required && (
          <span className="text-xs text-muted-foreground">{gt("Required")}</span>
        )}
      </legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {question.options?.map((option) => {
          const chip = (
            <Button
              key={option.label}
              size="sm"
              variant={
                !question.multiSelect && answer.selections.includes(option.label)
                  ? "default"
                  : "outline"
              }
              aria-pressed={answer.selections.includes(option.label)}
              data-question-option
              onPointerDown={(event) => event.preventDefault()}
              onClick={() =>
                onChange({
                  ...answer,
                  skipped: false,
                  selections: question.multiSelect
                    ? answer.selections.includes(option.label)
                      ? answer.selections.filter((value) => value !== option.label)
                      : [...answer.selections, option.label]
                    : answer.selections.includes(option.label)
                      ? []
                      : [option.label],
                })
              }
            >
              {question.multiSelect && (
                <CheckboxMark checked={answer.selections.includes(option.label)} />
              )}
              {option.label}
            </Button>
          );
          if (!option.description) return chip;
          return (
            <Tooltip key={option.label}>
              <TooltipTrigger delay={OPTION_DESCRIPTION_DELAY_MS} render={chip} />
              <TooltipPopup side="bottom" variant="prose">
                {option.description}
              </TooltipPopup>
            </Tooltip>
          );
        })}
        {!question.required && (
          <Button
            size="sm"
            variant={answer.skipped ? "default" : "ghost"}
            aria-pressed={answer.skipped}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              speech.cancel();
              onChange({
                questionId: question.id,
                selections: [],
                text: "",
                skipped: !answer.skipped,
              });
            }}
          >
            {answer.skipped ? gt("Skipped") : gt("Skip")}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          ref={inputRef}
          className="min-w-40 flex-1"
          maxLength={4000}
          value={answer.text}
          readOnly={speech.freezesEditor}
          placeholder={gt("Other answer")}
          aria-label={gt("Other answer for: {question}", { question: question.text })}
          onChange={(event) => onChange({ ...answer, text: event.target.value, skipped: false })}
          // Keep typing out of the composer's key handling, but let bound app shortcuts through.
          onKeyDown={(event) => {
            if (!hasCommandForKeyDown(event.nativeEvent)) event.stopPropagation();
          }}
        />
        <TextFieldSpeechControls speech={speech} disabled={disabled} />
      </div>
    </fieldset>
  );
}
