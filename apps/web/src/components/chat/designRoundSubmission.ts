import {
  DesignRoundStep,
  type DesignRound,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { create } from "zustand";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

const Choice = Schema.Literals(["X", "Y", "Not sure", "Like both", "Like neither"]);
export type Choice = typeof Choice.Type;
const SavedRound = Schema.Struct({
  source: Schema.String,
  round: Schema.Struct({ title: Schema.String, steps: Schema.Array(DesignRoundStep) }),
  answers: Schema.Record(Schema.String, Choice),
  submitted: Schema.optional(Schema.Boolean),
  sent: Schema.optional(Schema.Record(Schema.String, Choice)),
  notes: Schema.optional(Schema.Array(Schema.String)),
});
export const stepId = (step: Step) => `${step.key}:${step.revision}`;

export type Step = DesignRound["steps"][number];
type Answers = Readonly<Record<string, Choice>>;

/**
 * Every step is drawn before anything is picked. A step built on an earlier step carries a
 * version drawn on each of that step's options, so the one shown matches the earlier pick.
 * "Like both", "Like neither" and "Not sure" keep the version drawn on X.
 */
export function shownOptions(
  step: Step,
  steps: readonly Step[],
  answers: Answers,
  seen: ReadonlySet<Step> = new Set(),
): {
  X: Step["X"];
  Y: Step["Y"];
  basis: { step: Step; on: "X" | "Y"; title: string; followsPick: boolean } | null;
} {
  if (!step.builtOn) return { X: step.X, Y: step.Y, basis: null };
  const { key, ifY } = step.builtOn;
  const candidates = steps.filter((entry) => entry !== step && entry.key === key);
  const base = candidates.find((entry) => answers[stepId(entry)]) ?? candidates[0];
  const answer = base ? answers[stepId(base)] : undefined;
  const on = answer === "Y" ? "Y" : "X";
  const pair = on === "Y" ? ifY : step;
  // Revised rounds keep older steps, so guard against a loop across revisions.
  if (!base || seen.has(base)) return { X: pair.X, Y: pair.Y, basis: null };
  const baseShown = shownOptions(base, steps, answers, new Set([...seen, step]));
  return {
    X: pair.X,
    Y: pair.Y,
    basis: { step: base, on, title: baseShown[on].title, followsPick: answer === on },
  };
}

export const pickedText = (choice: Choice, options: ReturnType<typeof shownOptions>) =>
  choice === "X" || choice === "Y" ? `${choice} · ${options[choice].title}` : choice;

type SavedRound = typeof SavedRound.Type;

export const designRoundScope = (environmentId: EnvironmentId, threadId: ThreadId | undefined) =>
  `t3:design-round:${environmentId}:${threadId ?? "test"}:`;

export const designRoundStorageKey = (
  environmentId: EnvironmentId,
  threadId: ThreadId | undefined,
  round: DesignRound,
) => `${designRoundScope(environmentId, threadId)}${round.title}`;

/**
 * Per thread: the round last picked in during this session, and the round its composer will
 * send. The composer sends the picked-in round while that has unsent answers, otherwise the
 * thread's latest round, so an abandoned older round never rides along with a message.
 */
const useRoundRouting = create<{
  readonly touched: Readonly<Record<string, string>>;
  readonly served: Readonly<Record<string, string>>;
}>()(() => ({ touched: {}, served: {} }));

const routeDesignRound = (route: "touched" | "served", scope: string, key: string) =>
  useRoundRouting.setState((previous) =>
    previous[route][scope] === key
      ? previous
      : { ...previous, [route]: { ...previous[route], [scope]: key } },
  );

export const touchDesignRound = (scope: string, key: string) =>
  routeDesignRound("touched", scope, key);
export const serveDesignRound = (scope: string, key: string) =>
  routeDesignRound("served", scope, key);
export const useTouchedDesignRound = (scope: string | null) =>
  useRoundRouting((state) => (scope === null ? undefined : state.touched[scope]));
/** Undefined until a composer for the thread has said which round it sends. */
export const useServedDesignRound = (scope: string) =>
  useRoundRouting((state) => state.served[scope]);

const emptyRound = (round: DesignRound): SavedRound => ({
  source: JSON.stringify(round),
  round,
  answers: {},
});

function mergeDesignRound(saved: SavedRound, round: DesignRound): SavedRound {
  const source = JSON.stringify(round);
  if (saved.source === source) return saved;
  const current = saved.round.steps.find((step) => !saved.answers[stepId(step)]);
  const retained = saved.round.steps.filter(
    (step) => saved.answers[stepId(step)] || step === current,
  );
  const ids = new Set(retained.map(stepId));
  return {
    ...saved,
    source,
    round: {
      title: round.title,
      steps: [...retained, ...round.steps.filter((step) => !ids.has(stepId(step)))],
    },
  };
}

export function pendingSubmission(saved: SavedRound) {
  const { round, answers } = saved;
  const sent = saved.sent ?? {};
  const notes = saved.notes ?? [];
  const moved = (step: Step) => sent[stepId(step)] !== answers[stepId(step)];
  const pendingSteps = round.steps.flatMap((step) => {
    const answer = answers[stepId(step)];
    if (!answer) return [];
    const options = shownOptions(step, round.steps, answers);
    const basis = options.basis;
    const previousBasis = basis ? shownOptions(step, round.steps, sent).basis : null;
    if (
      !moved(step) &&
      (!basis ||
        (basis.on === previousBasis?.on &&
          basis.title === previousBasis.title &&
          !moved(basis.step)))
    )
      return [];
    const drawnOn = basis ? ` (drawn on ${basis.step.key}: ${basis.on} · ${basis.title})` : "";
    return [
      {
        id: stepId(step),
        answer,
        line: `- ${step.key} · ${step.question}: ${pickedText(answer, options)}${drawnOn}`,
      },
    ];
  });
  if (pendingSteps.length === 0 && notes.length === 0) return null;
  const unanswered = round.steps.filter((step) => !answers[stepId(step)]).map((step) => step.key);
  const heading =
    pendingSteps.length > 0 &&
    pendingSteps.every(({ id, answer }) => sent[id] && sent[id] !== answer)
      ? "Changed answers"
      : "Answers";
  return {
    text: [
      `## ${heading}\n\nDesign round: ${round.title}`,
      ...pendingSteps.map(({ line }) => line),
      ...(notes.length ? ["Notes:", ...notes.map((note) => `- ${note}`)] : []),
      ...(unanswered.length ? [`Not answered yet: ${unanswered.join(", ")}`] : []),
    ].join("\n"),
    answered: round.steps.length - unanswered.length,
    total: round.steps.length,
    sent: Object.fromEntries(pendingSteps.map(({ id, answer }) => [id, answer])),
    notes,
  };
}

const OptionalSavedRound = Schema.NullOr(SavedRound);
const useRoundOptOut = create<Readonly<Record<string, string>>>()(() => ({}));

export const submitsDesignAnswers = (pendingText: string, optedOutText: string | undefined) =>
  pendingText !== optedOutText;

function setRoundOptOut(key: string, text?: string) {
  useRoundOptOut.setState((previous) => {
    if (previous[key] === text) return previous;
    const next = { ...previous };
    if (text === undefined) delete next[key];
    else next[key] = text;
    return next;
  }, true);
}

export function useDesignRound(
  key: string,
  round: DesignRound,
): {
  saved: SavedRound;
  pending: ReturnType<typeof pendingSubmission>;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  update: (change: (saved: SavedRound) => SavedRound) => void;
};
export function useDesignRound(
  key: string | null,
  round: DesignRound | undefined,
): {
  saved: SavedRound | null;
  pending: ReturnType<typeof pendingSubmission>;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  update: (change: (saved: SavedRound) => SavedRound) => void;
};
export function useDesignRound(key: string | null, round: DesignRound | undefined) {
  const [stored, write] = useLocalStorage(key ?? "", null, OptionalSavedRound);
  const optedOutText = useRoundOptOut((state) => (key === null ? undefined : state[key]));
  const saved = round ? mergeDesignRound(stored ?? emptyRound(round), round) : null;
  const pending = saved ? pendingSubmission(saved) : null;
  const enabled = pending !== null && submitsDesignAnswers(pending.text, optedOutText);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the round revisions first seen by the card or composer
  useEffect(() => {
    if (key === null || !round || saved === stored) return;
    writeLocalStorageValue(
      key,
      (current) => mergeDesignRound(current ?? emptyRound(round), round),
      null,
      OptionalSavedRound,
    );
  }, [key, round, saved, stored]);

  return {
    saved,
    pending,
    enabled,
    setEnabled: (enabled: boolean) => {
      if (key !== null && pending) setRoundOptOut(key, enabled ? undefined : pending.text);
    },
    update: (change: (saved: SavedRound) => SavedRound) => {
      if (key === null || !round) return;
      write((stored) => {
        const current = mergeDesignRound(stored ?? emptyRound(round), round);
        const next = change(current);
        if (next !== current) setRoundOptOut(key);
        return next;
      });
    },
  };
}

export type DesignRoundSubmission = NonNullable<ReturnType<typeof pendingSubmission>> & {
  key: string;
};

export function readDesignRoundSubmission(
  key: string,
  round: DesignRound,
): DesignRoundSubmission | undefined {
  const stored = readLocalStorageValue(key, null, OptionalSavedRound);
  const pending = stored && pendingSubmission(mergeDesignRound(stored, round));
  if (pending && submitsDesignAnswers(pending.text, useRoundOptOut.getState()[key])) {
    return { key, ...pending };
  }
}

export function acknowledgeDesignRoundSubmission(submission: DesignRoundSubmission) {
  writeLocalStorageValue(
    submission.key,
    (saved) => {
      if (!saved) return saved;
      const notes = saved.notes ?? [];
      const sentNotes = submissionsInFlight.get(submission) ?? submission.notes;
      const clearsNotes =
        sentNotes.length > 0 && sentNotes.every((note, index) => notes[index] === note);
      if (clearsNotes) {
        for (const [other, remaining] of submissionsInFlight) {
          if (other === submission || other.key !== submission.key) continue;
          const overlap = Math.min(remaining.length, sentNotes.length);
          if (remaining.slice(0, overlap).every((note, index) => sentNotes[index] === note)) {
            submissionsInFlight.set(other, remaining.slice(overlap));
          }
        }
      }
      return {
        ...saved,
        submitted: true,
        sent: { ...saved.sent, ...submission.sent },
        notes: clearsNotes ? notes.slice(sentNotes.length) : notes,
      };
    },
    null,
    OptionalSavedRound,
  );
}

export const allowsDesignAnswers = (prompt: string) => !prompt.trimStart().startsWith("/");

export function appendDesignAnswers(text: string, submission: DesignRoundSubmission | undefined) {
  return submission ? [text, submission.text].filter(Boolean).join("\n\n") : text;
}

// Slub may fold another send into the same typing hold before this batch is acknowledged.
const submissionsInFlight = new Map<DesignRoundSubmission, readonly string[]>();

export function designRoundSubmissionInFlight(submission: DesignRoundSubmission) {
  return [...submissionsInFlight.keys()].some(
    (active) => active.key === submission.key && active.text === submission.text,
  );
}

export function setDesignRoundSubmissionInFlight(
  submission: DesignRoundSubmission,
  inFlight: boolean,
) {
  if (inFlight) submissionsInFlight.set(submission, submission.notes);
  else submissionsInFlight.delete(submission);
}
