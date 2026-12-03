import {
  askChatModel,
  describeFailure,
  keyedProviders,
  type ClassifierFetch,
  type ClassifierKeys,
  type ClassifierProvider,
  type ClassifierUserPart,
} from "./classifierModels.ts";

// Project guess: while a draft has no project, a small fast model reads what was written or pasted
// and picks the project it belongs to. Plain fetch, like the Auto thinking classifier, so it is
// easy to test; the server wraps it in projectGuessServer.ts. Every failure is "no guess".

/** The knobs to tweak: time budget, how much is sent, and how sure the model must be. */
export const PROJECT_GUESS = {
  timeoutMs: 2500,
  /** gpt-oss reasons before it answers, and those tokens count here. */
  maxTokens: 500,
  textChars: 2000,
  maxProjects: 40,
  recentThreadTitles: 3,
  titleChars: 80,
  maxImages: 2,
  /** Below this the label stays "No project". */
  minConfidence: 0.4,
  /** Below this, the project the user just left wins when it was a plausible candidate. */
  originWinsBelow: 0.7,
  reasonMaxWords: 10,
} as const;

export const PROJECT_GUESS_SYSTEM = `You pick which of the user's projects a new, unsent message belongs to, before they send it.
The message may be text, pasted text, or a screenshot or photo. Match it to the project whose name, folder and recent thread titles it fits best.

Rules:
- Pick a project only when the message is clearly about that project's subject.
- The written words outweigh any screenshot. Screenshots are often of Slub Code itself, the chat app the user is typing in (a sidebar of threads, chat replies, a composer, buttons like Cite or Read aloud); the chat shown inside can be about any project. When the words ask to change how the app's buttons, chats, threads, sidebar, composer or code blocks work, pick the Slub Code project, not the project the screenshot's chat is about.
- Generic messages, small talk, and things that fit no listed project get projectId null.
- The user may have just been working in one project (named below). When the message could reasonably go either way, choose that one. A clearly different topic still goes to the project it fits.
- confidence is 0 to 1: how sure you are that this project is right.
- alternatives lists the ids of other projects that are also plausible (at most two, possibly none).

Reply with JSON only: {"projectId":"<id>"|null,"confidence":<0..1>,"alternatives":["<id>"],"reason":"<at most 10 words>"}`;

export interface ProjectGuessCandidate {
  readonly id: string;
  readonly name: string;
  /** The folder's last segment only; paths are never sent. */
  readonly folder: string;
  /** Newest first. */
  readonly recentThreadTitles: ReadonlyArray<string>;
}

export interface ProjectGuessRequest {
  readonly text: string;
  /** `data:image/...;base64,` URLs, already downscaled. */
  readonly images?: ReadonlyArray<string> | undefined;
  readonly originProjectId?: string | null | undefined;
  /** Most recent first. */
  readonly projects: ReadonlyArray<ProjectGuessCandidate>;
}

export interface ProjectGuessDecision {
  readonly projectId: string | null;
  readonly confidence: number;
  readonly reason: string;
  readonly provider?: ClassifierProvider | undefined;
  /** Whether the project the user just left won a close call. */
  readonly originBias?: boolean | undefined;
  readonly failure?: string | undefined;
  readonly ms: number;
}

const noGuess = (failure: string, ms = 0): ProjectGuessDecision => ({
  projectId: null,
  confidence: 0,
  reason: "",
  failure,
  ms,
});

const clip = (text: string, chars: number) =>
  text.length <= chars ? text : `${text.slice(0, chars - 1)}…`;

/** The slice of the projects that is sent: the most recent few, with their newest thread titles. */
export function limitCandidates(
  projects: ReadonlyArray<ProjectGuessCandidate>,
  originProjectId: string | null | undefined,
): ReadonlyArray<ProjectGuessCandidate> {
  const kept = projects.slice(0, PROJECT_GUESS.maxProjects);
  const origin = projects.find((project) => project.id === originProjectId);
  return origin !== undefined && !kept.includes(origin) ? [...kept.slice(0, -1), origin] : kept;
}

/** Short ids ("P1") keep the prompt small and give the model nothing to misspell. */
const shortId = (index: number) => `P${index + 1}`;

/** The text the model reads: where the user just was, the projects, then the draft. */
export function buildProjectGuessPrompt(
  request: ProjectGuessRequest,
  options: { readonly imagesAttached: boolean },
): string {
  const k = PROJECT_GUESS;
  const projects = limitCandidates(request.projects, request.originProjectId);
  const originIndex = projects.findIndex((project) => project.id === request.originProjectId);
  const list = projects
    .map((project, index) => {
      const titles = project.recentThreadTitles
        .slice(0, k.recentThreadTitles)
        .map((title) => `"${clip(title.replace(/\s+/g, " ").trim(), k.titleChars)}"`)
        .join("; ");
      return `${shortId(index)} | ${project.name} | folder: ${project.folder} | recent threads: ${titles === "" ? "(none)" : titles}`;
    })
    .join("\n");
  const text = request.text.trim();
  const imageCount = Math.min(request.images?.length ?? 0, k.maxImages);
  const attachments =
    imageCount === 0
      ? "none"
      : options.imagesAttached
        ? `${imageCount} image(s), attached below`
        : `${imageCount} image(s), which you cannot see`;
  return [
    `The user was just working in: ${originIndex === -1 ? "none" : `${shortId(originIndex)} (${projects[originIndex]!.name})`}`,
    `Projects, most recent first:\n${list}`,
    `Attachments: ${attachments}`,
    `Unsent message (${text.length} characters${text.length > k.textChars ? `, first ${k.textChars} shown` : ""}):\n<<<\n${clip(text, k.textChars)}\n>>>`,
  ].join("\n\n");
}

export interface ParsedGuessReply {
  readonly projectId: string | null;
  readonly confidence: number;
  readonly alternatives: ReadonlyArray<string>;
  readonly reason: string;
}

/** Reads the model's JSON answer into real project ids; null when it is unusable. */
export function parseProjectGuessReply(
  content: string,
  projects: ReadonlyArray<Pick<ProjectGuessCandidate, "id" | "name">>,
): ParsedGuessReply | null {
  const json = content.match(/\{[\s\S]*\}/)?.[0];
  if (json === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { projectId, confidence, alternatives, reason } = parsed as Record<string, unknown>;
  const resolve = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const wanted = value.trim();
    const byShort = /^P(\d+)$/i.exec(wanted);
    if (byShort !== null) return projects[Number(byShort[1]) - 1]?.id ?? null;
    return (
      projects.find((project) => project.id === wanted)?.id ??
      projects.find((project) => project.name.toLowerCase() === wanted.toLowerCase())?.id ??
      null
    );
  };
  if (projectId !== null && typeof projectId !== "string") return null;
  const score = typeof confidence === "number" && Number.isFinite(confidence) ? confidence : null;
  if (score === null) return null;
  const words =
    typeof reason === "string" ? reason.replace(/\s+/g, " ").trim().split(" ").filter(Boolean) : [];
  return {
    projectId: projectId === null ? null : resolve(projectId),
    confidence: Math.min(1, Math.max(0, score)),
    alternatives: (Array.isArray(alternatives) ? alternatives : []).flatMap((value) => {
      const id = resolve(value);
      return id === null ? [] : [id];
    }),
    reason: words.slice(0, PROJECT_GUESS.reasonMaxWords).join(" ").replace(/[.]$/, ""),
  };
}

/**
 * The mild lean toward the project the user just left: on a close call, when it was a plausible
 * candidate, it wins. A confident answer for a different project is left alone, and so is a "no
 * project" answer. Anything below the minimum confidence is no guess.
 */
export function applyOriginBias(
  reply: ParsedGuessReply,
  originProjectId: string | null | undefined,
): {
  readonly projectId: string | null;
  readonly confidence: number;
  readonly originBias: boolean;
} {
  let { projectId, confidence } = reply;
  let originBias = false;
  if (
    projectId !== null &&
    originProjectId != null &&
    projectId !== originProjectId &&
    confidence < PROJECT_GUESS.originWinsBelow &&
    reply.alternatives.includes(originProjectId)
  ) {
    projectId = originProjectId;
    originBias = true;
  }
  if (projectId === null || confidence < PROJECT_GUESS.minConfidence) {
    return { projectId: null, confidence, originBias: false };
  }
  return { projectId, confidence, originBias };
}

/**
 * Guesses the project for a draft. Never throws and never blocks past the time budget. Images go
 * to OpenRouter's Gemini (Groq is text-only); without an OpenRouter key the text alone is judged,
 * and an image-only draft gets no guess.
 */
export async function guessProject(
  input: ProjectGuessRequest & {
    readonly keys: () => Promise<ClassifierKeys>;
    readonly fetch?: ClassifierFetch | undefined;
    readonly timeoutMs?: number | undefined;
    readonly now?: (() => number) | undefined;
  },
): Promise<ProjectGuessDecision> {
  const now = input.now ?? (() => performance.now());
  const started = now();
  const elapsed = () => Math.round(now() - started);
  const text = input.text.trim();
  const images = (input.images ?? []).slice(0, PROJECT_GUESS.maxImages);
  if (text === "" && images.length === 0) return noGuess("empty draft");
  const projects = limitCandidates(input.projects, input.originProjectId);
  if (projects.length === 0) return noGuess("no projects");

  const signal = AbortSignal.timeout(input.timeoutMs ?? PROJECT_GUESS.timeoutMs);
  const timedOut = new Promise<"timeout">((resolve) =>
    signal.addEventListener("abort", () => resolve("timeout"), { once: true }),
  );
  const attempt = async (): Promise<ProjectGuessDecision> => {
    const keys = await input.keys();
    const available = keyedProviders(keys);
    // With images, OpenRouter reads them; Groq can only judge the text.
    const plans = available.flatMap(({ provider, key }) => {
      const withImages = provider === "openrouter" && images.length > 0;
      if (!withImages && text === "") return [];
      return [{ provider, key, withImages }];
    });
    const ordered = [
      ...plans.filter((plan) => plan.withImages),
      ...plans.filter((plan) => !plan.withImages),
    ];
    if (ordered.length === 0) return noGuess("no usable key", elapsed());
    const failures: string[] = [];
    for (const { provider, key, withImages } of ordered) {
      if (signal.aborted) break;
      const prompt = buildProjectGuessPrompt({ ...input, images }, { imagesAttached: withImages });
      const user: string | ReadonlyArray<ClassifierUserPart> = withImages
        ? [
            { type: "text", text: prompt },
            ...images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
          ]
        : prompt;
      try {
        const answer = await askChatModel({
          provider,
          key,
          system: PROJECT_GUESS_SYSTEM,
          user,
          maxTokens: PROJECT_GUESS.maxTokens,
          signal,
          fetcher: input.fetch ?? fetch,
        });
        if ("failure" in answer) {
          failures.push(answer.failure);
          continue;
        }
        const reply = parseProjectGuessReply(answer.content, projects);
        if (reply === null) {
          failures.push(`${provider} bad reply`);
          continue;
        }
        const final = applyOriginBias(reply, input.originProjectId);
        return {
          ...final,
          reason: final.projectId === null ? "" : reply.reason,
          provider,
          ms: elapsed(),
        };
      } catch (error) {
        failures.push(describeFailure(provider, error, signal.aborted));
      }
    }
    return noGuess(failures.join("; ") || "timeout", elapsed());
  };
  const result = await Promise.race([attempt().catch(() => noGuess("error", elapsed())), timedOut]);
  return result === "timeout" ? noGuess("timeout", elapsed()) : result;
}
