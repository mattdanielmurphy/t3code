import {
  questionHasAnswer,
  type ThreadQuestion,
  type ThreadQuestionAnswer,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CheckboxMark } from "../ui/checkbox";
import { ComposerBanner } from "./ComposerBanner";

export function ComposerQuestions({
  questions,
  answers,
  disabled,
  held,
  onChange,
  onSendAnyway,
}: {
  questions: readonly ThreadQuestion[];
  answers: Readonly<Record<string, ThreadQuestionAnswer>>;
  disabled: boolean;
  held: boolean;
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
                <fieldset
                  key={question.id}
                  disabled={disabled}
                  className="min-w-0 space-y-1.5"
                  data-question-id={question.id}
                >
                  <legend className="text-sm font-medium text-foreground">
                    {question.text}{" "}
                    {question.required && (
                      <span className="text-xs text-muted-foreground">{gt("Required")}</span>
                    )}
                  </legend>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {question.options?.map((option) => (
                      <Button
                        key={option.label}
                        size="xs"
                        variant={
                          !question.multiSelect && answer.selections.includes(option.label)
                            ? "default"
                            : "outline"
                        }
                        aria-pressed={answer.selections.includes(option.label)}
                        data-question-option
                        title={option.description}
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
                    ))}
                    {!question.required && (
                      <Button
                        size="xs"
                        variant={answer.skipped ? "default" : "ghost"}
                        aria-pressed={answer.skipped}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() =>
                          onChange({
                            questionId: question.id,
                            selections: [],
                            text: "",
                            skipped: !answer.skipped,
                          })
                        }
                      >
                        {answer.skipped ? gt("Skipped") : gt("Skip")}
                      </Button>
                    )}
                  </div>
                  <Input
                    maxLength={4000}
                    value={answer.text}
                    placeholder={gt("Other answer")}
                    aria-label={gt("Other answer for: {question}", { question: question.text })}
                    onChange={(event) =>
                      onChange({ ...answer, text: event.target.value, skipped: false })
                    }
                    onKeyDown={(event) => event.stopPropagation()}
                  />
                </fieldset>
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
              {required && (
                <p>
                  {gt(
                    "Answer required questions before sending. The agent needs these decisions to continue.",
                  )}
                </p>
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
