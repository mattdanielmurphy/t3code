import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId, TurnItemId } from "./baseSchemas.ts";

const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
const Key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));
const OptionInput = Schema.Struct({
  title: Text,
  description: Text,
  html: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512_000)),
});
// Every step is drawn before the user picks anything, so a step that shows an earlier step's
// choice carries a version for each of that step's options; the card shows the one that was picked.
const BuiltOnInput = Schema.Struct({
  key: Key.annotate({
    description: "Key of the earlier step whose choice this step's pages show.",
  }),
  ifY: Schema.Struct({ X: OptionInput, Y: OptionInput }).annotate({
    description: "This step's same X and Y, drawn on the earlier step's Y.",
  }),
}).annotate({
  description:
    "Required when this step's pages show an earlier step's choice. X and Y are then drawn on that step's X.",
});
export const DesignRoundInput = Schema.Struct({
  title: Text,
  steps: Schema.Array(
    Schema.Struct({
      key: Key,
      question: Text,
      why: Schema.optional(Text),
      X: OptionInput,
      Y: OptionInput,
      builtOn: Schema.optional(BuiltOnInput),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});

const Page = Schema.Struct({
  attachmentId: Schema.String,
  title: Schema.String,
  height: Schema.Number,
  heights: Schema.optional(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
});
const Option = Schema.Struct({ title: Text, description: Text, page: Page });
export const DesignRoundStep = Schema.Struct({
  key: Key,
  revision: Schema.String,
  question: Text,
  why: Schema.optional(Text),
  X: Option,
  Y: Option,
  builtOn: Schema.optional(
    Schema.Struct({ key: Key, ifY: Schema.Struct({ X: Option, Y: Option }) }),
  ),
});
export const DesignRound = Schema.Struct({
  title: Text,
  steps: Schema.Array(DesignRoundStep).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type DesignRound = typeof DesignRound.Type;

/** One published page or design round, as a tool result carries it. */
export const DesignPage = Schema.Struct({
  ...Page.fields,
  designRound: Schema.optionalKey(DesignRound),
});
export type DesignPage = typeof DesignPage.Type;

export const ListDesignsInput = Schema.Struct({
  /** Only this thread's designs, each with its full page. */
  threadId: Schema.optionalKey(ThreadId),
});
export type ListDesignsInput = typeof ListDesignsInput.Type;

/** A design round or preview made in a thread. A repeat of the same title replaces the older one. */
export const DesignSummary = Schema.Struct({
  id: TurnItemId,
  threadId: ThreadId,
  threadTitle: Schema.String,
  projectId: ProjectId,
  projectTitle: Schema.String,
  title: Schema.String,
  kind: Schema.Literals(["round", "preview"]),
  updatedAt: IsoDateTime,
  attachmentId: Schema.String,
  /** The drawings a card shows: a round's first X and Y, or the preview itself. */
  thumbnails: Schema.Array(Schema.String),
  /** Questions in a round; 0 for a preview. */
  questions: NonNegativeInt,
  /** Present when one thread was asked for. */
  page: Schema.optionalKey(DesignPage),
});
export type DesignSummary = typeof DesignSummary.Type;

export const ListDesignsResult = Schema.Struct({
  designs: Schema.Array(DesignSummary),
  /** Older designs were left out. */
  truncated: Schema.Boolean,
});
export type ListDesignsResult = typeof ListDesignsResult.Type;

export class ListDesignsError extends Schema.TaggedError<ListDesignsError>()("ListDesignsError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
