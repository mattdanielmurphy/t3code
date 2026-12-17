// A small cold-start vocabulary. The longest matching sequence wins, even when
// it starts in the middle of a previous prompt or ends in a partial word.
const starters = [
  "Can you take a look at this?",
  "Can you please check if this works?",
  "Could you please take a look at this?",
  "Can you explain how this works?",
  "Can you help me figure out why this is happening?",
  "Can you make sure this works on iOS too?",
  "Can you show me what that looks like?",
  "Can you tell me what happened?",
  "Can you check if this is still happening?",
  "Can you give me an example?",
  "Can you look into this for me?",
  "Can you change this so that",
  "Can you walk me through it?",
  "Can you try that again?",
  "Can you find out what's going on?",
  "Can you see what I mean?",
  "Can you add a test for this?",
  "Could you do that for me?",
  "Would you mind taking a look at this?",
  "Do you know why this is happening?",
  "Do you think this is a good idea?",
  "Does that make sense?",
  "Can you fix this for me?",
  "Can we make this easier to use?",
  "Can we do the same thing on mobile?",
  "Please make sure it works on both desktop and mobile.",
  "Please let me know when it's done.",
  "Please add a regression test for this.",
  "Please go ahead and make the changes.",
  "Please run the tests and let me know how it goes.",
  "Please take a look at the latest changes.",
  "Please check whether this is still an issue.",
  "I want to be able to do this on my phone.",
  "I would like to see how this works.",
  "I don't think that's what I meant.",
  "I don't understand why this is happening.",
  "I was wondering if you could help me with this.",
  "I'm not sure what you mean by that.",
  "I'm trying to figure out how this works.",
  "I think we should do this differently.",
  "I need you to look into this.",
  "I need some help with this.",
  "I have a question about",
  "I was thinking about this.",
  "I just wanted to make sure",
  "I want this to work on iOS too.",
  "I don't want to have to",
  "Is there anything else I need to do?",
  "How long would it take to do this?",
  "How can we make this work?",
  "How do you feel about that?",
  "What are the next steps?",
  "What do you mean by that?",
  "What is the best way to do this?",
  "What would be the best way to do this?",
  "I'd like to know what you think.",
  "It looks like it's working now.",
  "It's still not working for me.",
  "That sounds good to me.",
  "That makes sense to me.",
  "Thanks for looking into this.",
  "Let me know if you need anything else.",
  "Let me know what you think.",
  "Let me know if you have any questions.",
  "Let me know when you're done.",
  "Thank you so much for your help.",
  "I'll get back to you on that.",
  "I'm looking forward to it.",
  "That would be great.",
  "That works for me.",
  "What do you think about this?",
  "What's the difference between the two?",
  "What would you recommend?",
  "What happens if I do this?",
  "How do I get this working?",
  "How does this work on mobile?",
  "Is there a way to do this automatically?",
  "Is it possible to do that?",
  "Why is this happening?",
  "When you're done with that",
  "as soon as possible",
  "at the same time",
  "in the meantime",
  "in the first place",
  "on my iPhone",
  "on the other hand",
  "on desktop and iOS",
  "the same way as before",
  "the rest of the app",
  "the latest version",
  "the current thread",
  "the next time I open the app",
  "without having to do it manually",
  "and let me know when you're done.",
  "and make sure everything still works.",
  "and see if that fixes it.",
  "and tell me what you find.",
].join("\n");

type Entry =
  | {
      readonly message: {
        readonly role: string;
        readonly text: string;
        readonly createdBy?: string;
        readonly senderThreadId?: string;
        readonly scheduledTaskId?: string;
      };
    }
  | { readonly id: string };

// Only already-visible human prompts from this thread. Never retain an index
// across composers, learn from an unsent draft, or ask a provider as keys arrive.
export function predictionHistory(entries: readonly Entry[]) {
  let history = "";
  for (
    let i = entries.length - 1;
    i >= Math.max(0, entries.length - 100) && history.length < 6000;
    i--
  ) {
    const entry = entries[i];
    if (!entry || !("message" in entry)) continue;
    const message = entry.message;
    if (
      message.role !== "user" ||
      (message.createdBy && message.createdBy !== "user") ||
      message.senderThreadId ||
      message.scheduledTaskId
    )
      continue;
    history += message.text.slice(0, 1200) + "\n";
  }
  return history;
}

export function inlinePrediction(value: string, history = ""): string | null {
  const line = value.slice(-200).split("\n").at(-1) ?? "";
  if (line.length < 4 || /^\s*[/#>$]/.test(line) || /[`@#/\\]\S*$/.test(line)) return null;
  const tail = line.match(/[\p{L}’' -]+$/u)?.[0]?.trimStart();
  if (!tail || !/\p{L} ?$/u.test(tail)) return null;
  const parts = tail.split(" ").slice(-7);
  const source = history + "\n" + starters;
  const folded = source.toLowerCase().replaceAll("’", "'");
  for (let i = 0; i < parts.length; i++) {
    const prefix = parts.slice(i).join(" ").toLowerCase().replaceAll("’", "'");
    const singleWord = !prefix.trimEnd().includes(" ");
    if (prefix.length < 4 || (singleWord && prefix.trimEnd().length < 5)) break;
    let at = -1;
    while ((at = folded.indexOf(prefix, at + 1)) !== -1) {
      if (at > 0 && !/\s/.test(source[at - 1]!)) continue;
      const rest = source.slice(at + prefix.length, at + prefix.length + 80);
      // Don't turn weak single-word matches into unrelated sentences, or
      // complete paths, links, identifiers and other non-prose text.
      if (singleWord && !prefix.endsWith(" ") && !/^\p{L}/u.test(rest)) continue;
      if (singleWord && i > 0 && prefix.endsWith(" ")) continue;
      const suffix = rest.match(/^(?: ?[\p{L}’'-]{1,22}(?=[ .?!,;:\n]|$)){1,8}[.?!]?/u)?.[0];
      if (!suffix || suffix.length < 2 || /[:/]/.test(rest[suffix.length] ?? "")) continue;
      if (singleWord && i > 0) {
        const wordEnd = suffix.match(/^\p{L}+/u)?.[0];
        if (!wordEnd || wordEnd.length < 2) continue;
        return wordEnd;
      }
      return suffix;
    }
  }
  return null;
}
