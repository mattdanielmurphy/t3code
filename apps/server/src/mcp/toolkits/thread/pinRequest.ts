const NEGATION = /\b(?:not|never|without|stop|avoid|quit|cannot|\w+n['’]t|dont|didnt|cant|wont)\b/i;
const OTHER_SUBJECT = /\b(?:I|we|they|agents?|why|did|who|how)\b/i;
const ASKING_YOU =
  /\b(?:(?:can|could|would|will) you|(?:want|need|like) you to|please|go ahead and)\s+(?:(?:please|also|just)\s+)*$/i;
const CLAUSE_START = /^(?:(?:ok|okay|yes|yeah|no|and|then|also|just|now|so|actually)\s+)*$/i;
const CHAINED = /\b(?:and|then)\s+(?:(?:also|then)\s+)?$/i;
const PIN_VERB =
  /\bpin\b(?!\s+(?:buttons?|icons?|menus?|sections?|order|guards?|rules?|fix|bugs?|state|is|was|isn)\b)/gi;
const KEEP_PINNED =
  /^(?:please\s+)?(?:keep|leave)\s+(?:it|this|that|them|these|those|the\s.+)\s+pinned(?:\s+(?:please|to the top|at the top))?$/i;

/**
 * True only for an instruction to pin. Complaints and negations ("I didn't pin these", "Do not pin
 * this") mention pinning too. Unclear wording is refused: the owner can pin with one click.
 */
export function asksToPin(text: string): boolean {
  return text.split(/[.!?;\n]+|\bbut\b/i).some((sentence) => {
    if (NEGATION.test(sentence)) return false;
    return sentence.split(/[,:]/).some((part) => {
      const clause = part.trim();
      if (KEEP_PINNED.test(clause)) return true;
      return [...clause.matchAll(PIN_VERB)].some((match) => {
        const before = clause.slice(0, match.index);
        if (CLAUSE_START.test(before) || ASKING_YOU.test(before)) return true;
        return CHAINED.test(before) && !OTHER_SUBJECT.test(before);
      });
    });
  });
}
