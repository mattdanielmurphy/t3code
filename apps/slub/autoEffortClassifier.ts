import {
  askChatModel,
  CLASSIFIER_MODELS,
  describeFailure,
  keyedProviders,
  type ClassifierFetch,
  type ClassifierProvider,
} from "./classifierModels.ts";
import { scoreAutoEffort, TOP_PHRASES, type AutoEffortTier } from "./thinkingEffort.ts";

// Auto thinking level: a small fast model reads the new prompt (plus a little of the thread) and
// picks the tier. Plain fetch, no Effect, so it is easy to test; the server wraps it in
// autoEffortClassifierServer.ts. On any failure it falls back to the text rules, which never pick
// low: a failed call costs a little extra thinking, never too little.

/** The knobs to tweak: models, time budget and how much text is sent. */
export const AUTO_EFFORT_CLASSIFIER = {
  ...CLASSIFIER_MODELS,
  /** The whole decision, every provider tried and key reads included, fits in this. */
  timeoutMs: 4000,
  /** gpt-oss reasons before it answers, and those tokens count here. */
  maxTokens: 400,
  /** The new prompt: its start and end are sent, the middle of a very long one is cut. */
  promptHeadChars: 3000,
  promptTailChars: 1000,
  /** Earlier messages: the last two user prompts and the last assistant reply, each cut. */
  historyUserChars: 500,
  historyAssistantChars: 1500,
  reasonMaxWords: 8,
} as const;

export const AUTO_EFFORT_CLASSIFIER_SYSTEM = `You set the thinking level for a strong AI coding agent before it answers the user's NEW message.
Judge how much thinking the agent needs to do the work the NEW message asks for well. Judge the work, not the length of the message.

Tiers:
- low: trivial only, with nothing to check or work out. Thanks or acknowledgements with nothing left to do, small talk, or a lookup with one obvious answer.
- normal: one clear, contained task or question, including reading a screenshot or file and answering a plain question about it.
- high: several asks at once, building or changing features, debugging, investigating, design or architecture, planning, reviews, anything subtle or with tradeoffs.

Low is the costly mistake: a low-rated answer skims and misses things. When unsure between low and normal, pick normal.
Never low:
- Anything that asks the agent to look at, check or find out something real: the user's computer, apps, processes, files, logs, code, accounts or data.
- "Why", "how is that possible" or "what's going on" about a surprising result, even as a short shocked reaction ("wtf, how?"). The user wants the cause found: that is investigating, so high.
- top: the user asks for deep thought ("think hard", "ultrathink"), or a hard open-ended problem where mistakes are costly.

Rules:
- If the NEW message approves, confirms or continues work from the recent conversation ("ok go", "do it", "yes", "sounds good", "continue"), rate the work it approves, not the words. Approving a build, rewrite, fix or plan is high.
- A correction, objection or new constraint that redirects unfinished work carries that work forward, even without a question or command. Read the recent conversation and rate what the agent needs to do under the corrected direction. If the user explicitly cancels the work, rate only what remains.
- Example: While the agent is investigating a bug, "I didn't mean for you to click around. This app has a CLI." redirects the investigation, so pick high. "Actually, call the tab Overview" during a simple rename is normal.
- A short question can still need deep thought; a short question about everyday facts or an email does not.
- An attachment alone does not make a message harder; judge what is asked about it.
- Choose low for a reaction or musing only when the conversation leaves nothing for the agent to do. Tone and lack of an explicit ask do not make a course correction idle talk.
- Pick the higher tier only when the ask itself is genuinely unclear, never because the message is long or has many sentences.

Reply with JSON only: {"tier":"low"|"normal"|"high"|"top","reason":"<at most 8 words>"}`;

export type AutoEffortProvider = ClassifierProvider;

export interface AutoEffortHistoryMessage {
  readonly role: string;
  readonly text: string;
  readonly streaming?: boolean | undefined;
}

export interface AutoEffortAttachment {
  readonly type: string;
  readonly sizeBytes?: number | undefined;
  readonly source?: unknown;
}

export interface AutoEffortClassifierInput {
  readonly text: string;
  readonly attachments?: ReadonlyArray<AutoEffortAttachment> | undefined;
  /** The thread's earlier messages, oldest first; only the last few are sent. */
  readonly history?: ReadonlyArray<AutoEffortHistoryMessage> | undefined;
}

export interface AutoEffortDecision {
  readonly tier: AutoEffortTier;
  readonly reason: string;
  readonly source: "model" | "phrase" | "local" | "fallback";
  readonly provider?: AutoEffortProvider | undefined;
  /** Why the classifier was not used, for the server log. */
  readonly failure?: string | undefined;
  readonly ms: number;
}

const TIERS: ReadonlyArray<AutoEffortTier> = ["low", "normal", "high", "top"];
const THANKS = /^(?:thanks|thank you)(?: so much)?[.!]*$/i;
const CONTINUE =
  /^(?:(?:ok(?:ay)?|yes)[, ]+)?(?:go ahead|do it|proceed|continue|keep going)[.!]*$/i;

export function localAutoEffortDecision(
  input: AutoEffortClassifierInput,
): AutoEffortDecision | null {
  if (TOP_PHRASES.test(input.text)) {
    return { tier: "top", reason: "asked to think hard", source: "phrase", ms: 0 };
  }
  if (!input.attachments?.length && THANKS.test(input.text.trim())) {
    return { tier: "low", reason: "just thanks", source: "local", ms: 0 };
  }
  return null;
}

/** What Auto uses when the classifier cannot answer: the text rules, never below normal. */
export function fallbackDecision(
  input: AutoEffortClassifierInput,
  failure: string,
  ms = 0,
): AutoEffortDecision {
  const { tier, reasons } = scoreAutoEffort(input);
  if (tier === "normal" && CONTINUE.test(input.text.trim())) {
    const earlier = input.history?.findLast(
      (message) => message.role === "user" && !message.streaming && message.text.trim() !== "",
    );
    if (earlier !== undefined) {
      const earlierTier = scoreAutoEffort(earlier).tier;
      if (earlierTier === "high" || earlierTier === "top") {
        return { tier: "high", reason: "continuing earlier work", source: "fallback", failure, ms };
      }
    }
  }
  return {
    tier: tier === "low" ? "normal" : tier,
    reason: reasons.length > 0 ? reasons.join(", ") : "default level",
    source: "fallback",
    failure,
    ms,
  };
}

const head = (text: string, chars: number) =>
  text.length <= chars ? text : `${text.slice(0, chars)} [...]`;
const tail = (text: string, chars: number) =>
  text.length <= chars ? text : `[...] ${text.slice(-chars)}`;

function describeAttachments(attachments: ReadonlyArray<AutoEffortAttachment>): string {
  if (attachments.length === 0) return "none";
  return attachments
    .map((attachment) => {
      if (attachment.type === "image") return "an image (screenshot or photo)";
      const tag = (attachment.source as { readonly _tag?: unknown } | undefined)?._tag;
      if (tag === "pasted-text")
        return `pasted text (${Math.max(1, Math.round((attachment.sizeBytes ?? 0) / 1000))} KB)`;
      return attachment.type === "file" ? "a file" : `a ${attachment.type} attachment`;
    })
    .join(", ");
}

/** The user message the classifier reads: a little of the thread, then the new prompt. */
export function buildClassifierPrompt(input: AutoEffortClassifierInput): string {
  const k = AUTO_EFFORT_CLASSIFIER;
  const settled = (input.history ?? []).filter(
    (message) =>
      message.streaming !== true &&
      (message.role === "user" || message.role === "assistant") &&
      message.text.trim() !== "",
  );
  const lastAssistant = settled.findLastIndex((message) => message.role === "assistant");
  const users = settled.flatMap((message, index) =>
    message.role === "user" ? [{ index, message }] : [],
  );
  const picked = [
    ...users.slice(-2),
    ...(lastAssistant === -1 ? [] : [{ index: lastAssistant, message: settled[lastAssistant]! }]),
  ].toSorted((left, right) => left.index - right.index);
  const history = picked
    .map(({ message }) =>
      message.role === "user"
        ? `[user] ${head(message.text.trim(), k.historyUserChars)}`
        : `[assistant] ${tail(message.text.trim(), k.historyAssistantChars)}`,
    )
    .join("\n\n");
  const text = input.text.trim();
  const prompt =
    text.length <= k.promptHeadChars + k.promptTailChars
      ? text
      : `${text.slice(0, k.promptHeadChars)}\n[... ${text.length - k.promptHeadChars - k.promptTailChars} characters cut ...]\n${text.slice(-k.promptTailChars)}`;
  return [
    `Recent conversation (oldest first, cut short):\n${history === "" ? "(none, this is the first message)" : history}`,
    `Attachments on the NEW message: ${describeAttachments(input.attachments ?? [])}`,
    `NEW message (${text.length} characters):\n<<<\n${prompt}\n>>>`,
  ].join("\n\n");
}

/** Reads the model's JSON answer; null when it is not a usable tier. */
export function parseClassifierReply(
  content: string,
): { readonly tier: AutoEffortTier; readonly reason: string } | null {
  const json = content.match(/\{[\s\S]*\}/)?.[0];
  if (json === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { tier, reason } = parsed as { tier?: unknown; reason?: unknown };
  const normalized = typeof tier === "string" ? tier.trim().toLowerCase() : "";
  if (!(TIERS as ReadonlyArray<string>).includes(normalized)) return null;
  return {
    tier: normalized as AutoEffortTier,
    reason: formatAutoEffortReason(typeof reason === "string" ? reason : ""),
  };
}

export function formatAutoEffortReason(reason: string): string {
  return reason
    .trim()
    .split(/\s+/)
    .slice(0, AUTO_EFFORT_CLASSIFIER.reasonMaxWords)
    .join(" ")
    .replace(/[.]$/, "");
}

type Fetch = ClassifierFetch;

async function askProvider(
  provider: AutoEffortProvider,
  key: string,
  prompt: string,
  signal: AbortSignal,
  fetcher: Fetch,
): Promise<{ readonly tier: AutoEffortTier; readonly reason: string } | string> {
  const answer = await askChatModel({
    provider,
    key,
    system: AUTO_EFFORT_CLASSIFIER_SYSTEM,
    user: prompt,
    maxTokens: AUTO_EFFORT_CLASSIFIER.maxTokens,
    signal,
    fetcher,
  });
  if ("failure" in answer) return answer.failure;
  return parseClassifierReply(answer.content) ?? `${provider} bad reply`;
}

/**
 * Picks the tier for a prompt. Never throws: clear local decisions short-circuit, then Groq is asked,
 * then OpenRouter (when Groq has no key or fails and time is left), all inside one time budget;
 * anything else lands on the fallback, which is never low.
 */
export async function classifyAutoEffort(
  input: AutoEffortClassifierInput & {
    /** Saved keys; a missing or empty one skips that provider. */
    readonly keys: () => Promise<Partial<Record<AutoEffortProvider, string | null | undefined>>>;
    readonly fetch?: Fetch | undefined;
    readonly timeoutMs?: number | undefined;
    readonly now?: (() => number) | undefined;
  },
): Promise<AutoEffortDecision> {
  const local = localAutoEffortDecision(input);
  if (local !== null) return local;
  const now = input.now ?? (() => performance.now());
  const started = now();
  const elapsed = () => Math.round(now() - started);
  const signal = AbortSignal.timeout(input.timeoutMs ?? AUTO_EFFORT_CLASSIFIER.timeoutMs);
  const timedOut = new Promise<"timeout">((resolve) =>
    signal.addEventListener("abort", () => resolve("timeout"), { once: true }),
  );
  const attempt = async (): Promise<AutoEffortDecision> => {
    const keys = await input.keys();
    const providers = keyedProviders(keys);
    if (providers.length === 0) return fallbackDecision(input, "no key", elapsed());
    const prompt = buildClassifierPrompt(input);
    const failures: string[] = [];
    for (const { provider, key } of providers) {
      if (signal.aborted) break;
      try {
        const answer = await askProvider(provider, key, prompt, signal, input.fetch ?? fetch);
        if (typeof answer !== "string")
          return { ...answer, source: "model", provider, ms: elapsed() };
        failures.push(answer);
      } catch (error) {
        failures.push(describeFailure(provider, error, signal.aborted));
      }
    }
    return fallbackDecision(input, failures.join("; ") || "timeout", elapsed());
  };
  const result = await Promise.race([
    attempt().catch(() => fallbackDecision(input, "error", elapsed())),
    timedOut,
  ]);
  return result === "timeout" ? fallbackDecision(input, "timeout", elapsed()) : result;
}
