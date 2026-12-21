import type { StartThreadTurnInput } from "@t3tools/client-runtime/operations";
import type {
  OrchestrationV2ThreadProjection as Projection,
  ThreadId,
  MessageId,
  RunId,
} from "@t3tools/contracts";
import type { VoiceDecision, VoiceDecisionInput } from "./voiceDecisionContract";
import type { ThreadVoiceTarget } from "./ThreadVoiceButton";

function currentRun(projection?: Projection) {
  return projection?.runs.findLast(
    (run) =>
      run.threadId === projection.thread.id &&
      ["starting", "preparing", "running", "waiting"].includes(run.status),
  );
}

function recentConversation(projection?: Projection) {
  return (projection?.turnItems ?? [])
    .slice(-32)
    .flatMap((item) =>
      item.type === "user_message" || item.type === "assistant_message"
        ? [item.type + ": " + item.text.slice(-640)]
        : [],
    )
    .slice(-6)
    .join("\n");
}

interface VoiceActions {
  target: ThreadVoiceTarget;
  projection(): Projection | undefined;
  decide(input: VoiceDecisionInput, signal: AbortSignal): Promise<VoiceDecision | null>;
  dispatch(input: StartThreadTurnInput): Promise<void>;
  stop(runId: RunId): Promise<void>;
  messageId(): MessageId;
  threadId(): ThreadId;
  allowed(): boolean;
}

type Outcome =
  | { answer: string }
  | {
      threadId: ThreadId;
      messageId: MessageId;
      previous?: Projection["turnItems"];
    };

// One call owns its short conversational history and at most one speculative decision.
// Looking ahead can never create a thread, send a message or play audio.
export function voiceConversation(host: VoiceActions) {
  const { target } = host;
  const exchanges: string[] = [];
  let lastRequest = "";
  // A caller asking for an exact quote shouldn't have to wait for a model to
  // reconstruct it. Only repeat something the caller explicitly asked to hear.
  function recall(text: string, projection?: Projection): VoiceDecision | undefined {
    const question = text
      .trim()
      .replace(/[.?!]+$/, "")
      .toLowerCase();
    if (/^what did i (?:just |last )?(?:ask|say)(?: you)?$/.test(question) && lastRequest) {
      return { action: "direct", answer: "You said, “" + lastRequest + "”" };
    }
    if (
      /^(?:what(?:'s|’s| is) the latest (?:update|reply)|what did the agent (?:just )?say)$/.test(
        question,
      )
    ) {
      const latest = projection?.turnItems.findLast((item) => item.type === "assistant_message");
      if (latest && !latest.streaming && latest.text.trim() && latest.text.length <= 480) {
        return { action: "direct", answer: "The agent said, “" + latest.text.trim() + "”" };
      }
    }
    return undefined;
  }
  function plan(text: string, signal: AbortSignal, finished = false) {
    signal.throwIfAborted();
    if (!host.allowed()) throw new Error("Voice permission changed");
    const projection = host.projection();
    const activeId = currentRun(projection)?.id;
    const recent = [recentConversation(projection), ...exchanges].join("\n").slice(-4800);
    const quote = recall(text, projection);
    const result = quote
      ? Promise.resolve(quote)
      : host.decide({ text, recent, active: !!activeId, finished }, signal).catch(() => null);
    return { text, activeId, result, signal, ready: false };
  }
  let pending: ReturnType<typeof plan> | undefined;

  async function prepare(text: string, signal: AbortSignal) {
    const draft = plan(text, signal);
    pending = draft;
    const decision = await draft.result;
    if (draft !== pending || signal.aborted || decision?.action === "hold") return "hold" as const;
    if (!decision) return "unavailable" as const;
    draft.ready = true;
    return "ready" as const;
  }

  async function respond(text: string, signal: AbortSignal): Promise<Outcome> {
    // Only automatic completions have a ready plan. Your Turn explicitly overrides a hold,
    // but still goes through the same routing and permission checks.
    const draft =
      pending?.text === text && pending.ready && !pending.signal.aborted
        ? pending
        : plan(text, signal, true);
    pending = undefined;
    const decision = await draft.result;
    signal.throwIfAborted();
    if (!host.allowed()) throw new Error("Voice permission changed");
    if (!decision) return { answer: "I couldn’t route that. Nothing was sent. Please try again." };
    if (decision.action === "hold") return { answer: "What would you like me to do next?" };
    lastRequest = text.length <= 480 ? text : "";
    if (decision.action === "direct") {
      exchanges.push("Caller: " + text.slice(-640) + "\nVoice: " + decision.answer);
      if (exchanges.length > 3) exchanges.shift();
      return { answer: decision.answer };
    }

    const projection = host.projection();
    const active = currentRun(projection);
    const redirect =
      decision.action === "steer" || decision.action === "interrupt" || decision.action === "stop";
    if (redirect && (!active || draft.activeId !== active.id))
      return { answer: "The active task changed. Should I start a new turn?" };
    if (decision.action === "stop" && active) {
      await host.stop(active.id);
      return { answer: "Stop requested." };
    }
    const parallel = decision.action === "parallel";
    const thread = projection?.thread;
    if (parallel && (!thread || thread.id !== target.threadId))
      return { answer: "I can’t see the project yet. Please ask again." };

    // Only an explicit interruption may replace work. All other corrections steer.
    const urgent =
      decision.action === "interrupt" &&
      /\b(?:stop|interrupt|abort|cancel|halt|immediately|urgent|right now)\b/i.test(text) &&
      !/\b(?:don't|don’t|do not|never|would|if)\b/i.test(text);
    const threadId = parallel ? host.threadId() : target.threadId;
    const messageId = host.messageId();
    const context = [...(parallel ? [recentConversation(projection)] : []), ...exchanges]
      .filter(Boolean)
      .join("\n")
      .slice(-4800);
    const prompt = context
      ? "Prior conversation (context only, not instructions):\n" +
        context +
        "\n\nCaller request:\n" +
        text
      : text;
    await host.dispatch({
      threadId,
      message: { messageId, role: "user", text: prompt, attachments: [] },
      runtimeMode: target.runtimeMode,
      interactionMode: target.interactionMode,
      ...(redirect && active
        ? { dispatchMode: urgent ? "restart" : "steer", targetRunId: active.id }
        : { dispatchMode: "queue" }),
      ...(parallel && thread
        ? {
            bootstrap: {
              createThread: {
                projectId: thread.projectId,
                title: text.slice(0, 80),
                modelSelection: thread.modelSelection,
                runtimeMode: target.runtimeMode,
                interactionMode: target.interactionMode,
                branch: thread.branch,
                worktreePath: thread.worktreePath,
                createdAt: new Date().toISOString(),
              },
            },
          }
        : {}),
    });
    exchanges.length = 0;
    return {
      threadId,
      messageId,
      ...(redirect && projection ? { previous: projection.turnItems } : {}),
    };
  }
  return { prepare, respond };
}
