// The small fast models behind Slub's cheap classifiers (Auto thinking level, project guess).
// Plain fetch, no Effect, so callers are easy to test. Each classifier keeps its own prompt and
// reply parser and shares the endpoints, the request shape and the key order from here.

/** The knobs to tweak: which models answer. */
export const CLASSIFIER_MODELS = {
  groqUrl: "https://api.groq.com/openai/v1/chat/completions",
  groqModel: "openai/gpt-oss-120b",
  openRouterUrl: "https://openrouter.ai/api/v1/chat/completions",
  openRouterModel: "google/gemini-2.5-flash-lite",
} as const;

export type ClassifierProvider = "groq" | "openrouter";

export type ClassifierFetch = (input: string, init: RequestInit) => Promise<Response>;

export type ClassifierKeys = Partial<Record<ClassifierProvider, string | null | undefined>>;

export type ClassifierUserPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } };

/** Providers with a saved key, in the order they are tried: Groq first, then OpenRouter. */
export function keyedProviders(
  keys: ClassifierKeys,
  order: ReadonlyArray<ClassifierProvider> = ["groq", "openrouter"],
): ReadonlyArray<{ readonly provider: ClassifierProvider; readonly key: string }> {
  return order.flatMap((provider) => {
    const key = keys[provider]?.trim();
    return key ? [{ provider, key }] : [];
  });
}

function requestBody(
  provider: ClassifierProvider,
  system: string,
  user: string | ReadonlyArray<ClassifierUserPart>,
  maxTokens: number,
) {
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  return provider === "groq"
    ? {
        model: CLASSIFIER_MODELS.groqModel,
        messages,
        temperature: 0,
        max_completion_tokens: maxTokens,
        response_format: { type: "json_object" },
        reasoning_effort: "low",
        include_reasoning: false,
      }
    : {
        model: CLASSIFIER_MODELS.openRouterModel,
        messages,
        temperature: 0,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
        // Never route prompts to a provider that keeps them.
        provider: { data_collection: "deny" },
      };
}

/** One chat completion. Resolves to the reply text, or a short failure for the server log. */
export async function askChatModel(input: {
  readonly provider: ClassifierProvider;
  readonly key: string;
  readonly system: string;
  /** Groq is text-only; image parts are only meant for OpenRouter. */
  readonly user: string | ReadonlyArray<ClassifierUserPart>;
  readonly maxTokens: number;
  readonly signal: AbortSignal;
  readonly fetcher: ClassifierFetch;
}): Promise<{ readonly content: string } | { readonly failure: string }> {
  const { provider } = input;
  const response = await input.fetcher(
    provider === "groq" ? CLASSIFIER_MODELS.groqUrl : CLASSIFIER_MODELS.openRouterUrl,
    {
      method: "POST",
      headers: { authorization: `Bearer ${input.key}`, "content-type": "application/json" },
      body: JSON.stringify(requestBody(provider, input.system, input.user, input.maxTokens)),
      signal: input.signal,
      redirect: "error",
    },
  );
  if (!response.ok) return { failure: `${provider} http ${response.status}` };
  const body = (await response.json()) as {
    choices?: ReadonlyArray<{ message?: { content?: unknown } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  return typeof content === "string" ? { content } : { failure: `${provider} bad reply` };
}

/** Why a provider attempt failed, for the server log. */
export function describeFailure(provider: ClassifierProvider, error: unknown, timedOut: boolean) {
  return `${provider} ${timedOut ? "timeout" : error instanceof Error ? error.name : "error"}`;
}
