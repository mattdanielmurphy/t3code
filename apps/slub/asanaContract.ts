import * as Schema from "effect/Schema";

export class SlubAsanaError extends Schema.TaggedError<SlubAsanaError>()("SlubAsanaError", {
  message: Schema.String,
}) {}

export const SlubAsanaLinkSource = Schema.Literals(["auto", "manual"]);

/** The card a thread is linked to. `name` is the card's name when it was linked. */
export const SlubAsanaLink = Schema.Struct({
  taskGid: Schema.String,
  projectGid: Schema.NullOr(Schema.String),
  name: Schema.String,
  url: Schema.String,
  source: SlubAsanaLinkSource,
  linkedAt: Schema.String,
});
export type SlubAsanaLink = typeof SlubAsanaLink.Type;

/** A card read from Asana, with the Slub project whose board holds it when there is one. */
export const SlubAsanaCard = Schema.Struct({
  gid: Schema.String,
  name: Schema.String,
  notes: Schema.String,
  url: Schema.String,
  projectGid: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
});
export type SlubAsanaCard = typeof SlubAsanaCard.Type;

/** A screenshot pasted or dropped into the feedback box, as base64. */
export const SlubFeedbackImage = Schema.Struct({
  name: Schema.String,
  mimeType: Schema.String,
  base64: Schema.String,
});
export type SlubFeedbackImage = typeof SlubFeedbackImage.Type;

/**
 * Reading what Asana looks like for a project or thread touches only Slub's own store, so it has
 * its own websocket method under read scope. Everything else changes settings or spends the saved
 * token, and shares a second method under settings-write scope. Each answers with the same picture
 * of the connection, plus the project's board and the thread's link when the input named them.
 */
export const SlubAsanaStateInput = Schema.Struct({
  action: Schema.Literal("state"),
  projectId: Schema.optional(Schema.String),
  threadId: Schema.optional(Schema.String),
});
export type SlubAsanaStateInput = typeof SlubAsanaStateInput.Type;

export const SlubAsanaChangeInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("connect"), token: Schema.String }),
  Schema.Struct({ action: Schema.Literal("disconnect") }),
  Schema.Struct({
    action: Schema.Literal("settings"),
    autoAttach: Schema.optional(Schema.Boolean),
    linkBase: Schema.optional(Schema.String),
    /** The board feedback goes to; empty goes back to the Slub Code project's board. */
    feedbackBoard: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    action: Schema.Literal("setBoard"),
    projectId: Schema.String,
    url: Schema.String,
  }),
  Schema.Struct({
    action: Schema.Literal("link"),
    threadId: Schema.String,
    projectId: Schema.optional(Schema.String),
    card: Schema.String,
  }),
  Schema.Struct({ action: Schema.Literal("unlink"), threadId: Schema.String }),
  // Reading a card spends the saved token.
  Schema.Struct({ action: Schema.Literal("card"), taskGid: Schema.String }),
  // A quick note from the toolbar's Feedback button, filed as a card on the feedback board.
  Schema.Struct({
    action: Schema.Literal("feedback"),
    text: Schema.String,
    threadId: Schema.optional(Schema.String),
    /** Where the note was written: app version, screen. Appended under the note. */
    context: Schema.optional(Schema.String),
    image: Schema.optional(SlubFeedbackImage),
  }),
]);
export type SlubAsanaChangeInput = typeof SlubAsanaChangeInput.Type;

export const SlubAsanaInput = Schema.Union([SlubAsanaStateInput, SlubAsanaChangeInput]);
export type SlubAsanaInput = typeof SlubAsanaInput.Type;

export const SlubAsanaResult = Schema.Struct({
  connected: Schema.Boolean,
  /** The token was saved, but Asana refused it: it was revoked or mistyped. */
  tokenRejected: Schema.Boolean,
  userName: Schema.NullOr(Schema.String),
  autoAttach: Schema.Boolean,
  linkBase: Schema.String,
  boardUrl: Schema.NullOr(Schema.String),
  /** Where feedback goes: the chosen board, else the Slub Code project's board, else none. */
  feedbackBoardUrl: Schema.NullOr(Schema.String),
  /** True when no board was chosen and the Slub Code project's board stands in. */
  feedbackBoardIsDefault: Schema.Boolean,
  link: Schema.NullOr(SlubAsanaLink),
  card: Schema.NullOr(SlubAsanaCard),
});
export type SlubAsanaResult = typeof SlubAsanaResult.Type;

/** What `t3_thread_card` and `t3_thread_read` tell an agent about a thread's card. */
export const SlubAsanaAgentCard = Schema.Struct({
  taskGid: Schema.String,
  name: Schema.String,
  url: Schema.String,
});
export type SlubAsanaAgentCard = typeof SlubAsanaAgentCard.Type;
