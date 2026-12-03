import * as Schema from "effect/Schema";

const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));
const Key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100));
const OptionInput = Schema.Struct({
  title: Text,
  description: Text,
  html: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512_000)),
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
});
export const DesignRound = Schema.Struct({
  title: Text,
  steps: Schema.Array(DesignRoundStep).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type DesignRound = typeof DesignRound.Type;
