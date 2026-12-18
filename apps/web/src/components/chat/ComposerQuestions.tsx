import {
  questionHasAnswer,
  type EnvironmentId,
  type ProjectId,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useRef } from "react";
import { hasCommandForKeyDown } from "~/shortcuts/dispatcher";
import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CheckboxMark } from "../ui/checkbox";
import { ButtonGroup } from "../ui/group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";
import {
  revealInlineQuestion,
  useInlineQuestionsInView,
  usePublishInlineFieldExtras,
} from "./inlineQuestionReveal";

// Option descriptions carry the context a choice needs, so they open faster than the app default.
const OPTION_DESCRIPTION_DELAY_MS = 150;

export function ComposerQuestions({
  inline = false,
  replyKey,
  questions,
  answers,
  disabled,
  held,
  environmentId,
  projectId,
  onChange,
  onSendAnswer,
  sendAnswerDisabled,
  onSendAnyway,
}: {
  /**
   * The questions are answered inside the thread, in the agent message that asked them; the
   * composer only points to them while they are out of view, and holds a send that skips them.
   */
  inline?: boolean;
  /** The thread's inline-reply key, so the fields in the thread get the composer's extras. */
  replyKey?: string | undefined;
  questions: readonly ThreadQuestion[];
  answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  disabled: boolean;
  held: boolean;
  environmentId: EnvironmentId;
  projectId?: ProjectId | null | undefined;
  onChange: (answer: ThreadQuestionAnswer) => void;
  onSendAnswer?: (answer: ThreadQuestionAnswer) => void;
  sendAnswerDisabled?: boolean;
  onSendAnyway: () => void;
}) {
  const gt = useGT();
  const unanswered = questions.filter((question) => !questionHasAnswer(answers[question.id]));
  const required = unanswered.some((question) => question.required);
  const inThreadInView = useInlineQuestionsInView(inline && questions.length > 0);
  // The per-option send arrow works in the thread too: it sends that answer with the reply.
  usePublishInlineFieldExtras(inline ? replyKey : undefined, { onSendAnswer, sendAnswerDisabled });
  if (!questions.length) return null;
  if (inline && !held && (inThreadInView || unanswered.length === 0)) return null;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="info">
        <div data-composer-questions>
          <div className="max-h-64 space-y-3 overflow-y-auto px-3 py-2">
            {inline ? (
              <button
                type="button"
                className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                data-inline-questions-pointer
                onClick={() => {
                  const first = unanswered[0] ?? questions[0];
                  if (first) revealInlineQuestion(first.id);
                }}
              >
                {gt(
                  "{count, plural, one {{count} question open in the thread ↑} other {{count} questions open in the thread ↑}}",
                  { count: unanswered.length },
                )}
              </button>
            ) : null}
            {(inline ? [] : questions).map((question) => {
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
                  onSendAnswer={onSendAnswer}
                  sendAnswerDisabled={sendAnswerDisabled}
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
                    if (inline) {
                      const first = unanswered[0];
                      if (first) revealInlineQuestion(first.id);
                      return;
                    }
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

export function QuestionFieldset({
  question,
  answer,
  disabled,
  onSendAnswer,
  sendAnswerDisabled,
  environmentId,
  projectId,
  onChange,
}: {
  question: ThreadQuestion;
  answer: ThreadQuestionAnswer;
  disabled: boolean;
  onSendAnswer: ((answer: ThreadQuestionAnswer) => void) | undefined;
  sendAnswerDisabled: boolean | undefined;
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
          const selected = answer.selections.includes(option.label);
          const variant = !question.multiSelect && selected ? "default" : "outline";
          const selections = question.multiSelect
            ? selected
              ? answer.selections
              : [...answer.selections, option.label]
            : [option.label];
          const chip = (
            <Button
              size="sm-multiline"
              variant={variant}
              className={
                onSendAnswer ? "min-w-0 shrink pointer-coarse:after:hidden" : "min-w-0 shrink"
              }
              aria-pressed={selected}
              data-question-option
              onPointerDown={(event) => event.preventDefault()}
              onClick={() =>
                onChange({
                  ...answer,
                  skipped: false,
                  selections: selected
                    ? answer.selections.filter((value) => value !== option.label)
                    : selections,
                })
              }
            >
              {question.multiSelect && <CheckboxMark checked={selected} />}
              <span className="min-w-0 wrap-anywhere text-start">{option.label}</span>
            </Button>
          );
          return (
            <ButtonGroup key={option.label} className="group/answer max-w-full min-w-0">
              {option.description ? (
                <Tooltip>
                  <TooltipTrigger delay={OPTION_DESCRIPTION_DELAY_MS} render={chip} />
                  <TooltipPopup side="bottom" variant="prose">
                    {option.description}
                  </TooltipPopup>
                </Tooltip>
              ) : (
                chip
              )}
              {onSendAnswer && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant={variant}
                  className="h-auto pointer-coarse:after:hidden"
                  aria-label={gt("Send {answer}", { answer: option.label })}
                  disabled={sendAnswerDisabled}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => onSendAnswer({ ...answer, selections, skipped: false })}
                >
                  <ArrowUpIcon
                    aria-hidden="true"
                    className="opacity-0 group-hover/answer:opacity-100 group-focus-within/answer:opacity-100 [@media(hover:none)]:opacity-100"
                  />
                </Button>
              )}
            </ButtonGroup>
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
