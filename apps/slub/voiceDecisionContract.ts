import * as Schema from "effect/Schema";

// No tools, destination identifiers or rewritten instructions cross this boundary.
export const VoiceDecisionInput = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32_000)),
  recent: Schema.String.check(Schema.isMaxLength(4800)),
  active: Schema.Boolean,
  /** The caller explicitly yielded with Your Turn, even if the last pause was ambiguous. */
  finished: Schema.optionalKey(Schema.Boolean),
});
export type VoiceDecisionInput = typeof VoiceDecisionInput.Type;

const actions = ["hold", "direct", "thread", "steer", "interrupt", "parallel"] as const;
export const ConversationDecision = Schema.Struct({
  action: Schema.Literals(actions),
  answer: Schema.String,
});
export const VoiceDecision = Schema.Struct({
  action: Schema.Literals([...actions, "stop"]),
  answer: Schema.String,
});
export type VoiceDecision = typeof VoiceDecision.Type;
export const VoiceDecisionResult = Schema.NullOr(VoiceDecision);

// Recognizers often punctuate an unfinished clause as a sentence. Keep these
// high-confidence fragments together before spending a model call on readiness.
export function looksIncompleteThought(text: string): boolean {
  const phrase = text.trim().toLowerCase().replaceAll("’", "'");
  if (/([,;:\-–—(["“]|\.{2,}|…)$/.test(phrase)) return true;
  const clauses = phrase.split(/[.!?]+(?:\s+|$)/).filter(Boolean);
  const tail = clauses.at(-1) ?? "";
  const tokens = tail.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];
  const last = tokens.at(-1) ?? "";
  // Speech recognition invents terminal punctuation at a breath. A short
  // question stem without a predicate still needs its continuation.
  const stem = tokens.join(" ");
  if (
    (/^how (many|much)( [^ ]+){0,2}$/.test(stem) &&
      !/\b(is|was|are|were|do|did|does|can|will|would|should|left|more|longer|remain|failed|passed|changed)\b/.test(
        stem,
      )) ||
    /^(can|could|will|would|should|did|do) (i|you|we|they)( please)?$/.test(stem) ||
    /^(when|if|while|because) (i|you|we|they|someone|somebody|the user)$/.test(stem) ||
    /\bwhat (i|we) (really )?(want|need|mean|want to do|need to do) is$/.test(stem) ||
    /\b(and|or|but|because|whether|a|an|the|my|your|our|their|um+|uh+)$/.test(stem)
  )
    return true;
  if (/[?!]["”')]*$/.test(phrase)) return false;
  if (
    /^(while|before|after|if|when|unless|until|although|of|to|for|from|into|with|about|between|during|hmm+|say|says|let's)$/.test(
      last,
    )
  )
    return true;
  if (/^(i|you|we|they|he|she|it|that|there|here)'(m|re|ll|ve|d|s)$/.test(last)) return true;
  if (
    last === "so" &&
    !/^(think|guess|hope|do|does|did|not|even|or|if|just)$/.test(tokens.at(-2) ?? "")
  )
    return true;
  if (clauses.length > 1 && tokens.length === 1 && /^(then|also|well|i|we|you|they)$/.test(last))
    return true;
  return (
    tokens.length <= 3 &&
    /^(when|whenever|if|unless|while|although|because|since|until|before|after|once)$/.test(
      tokens[0] ?? "",
    ) &&
    !/^(is|are|was|were|do|does|did|can|could|will|would|should|has|have|had)$/.test(
      tokens[1] ?? "",
    )
  );
}
