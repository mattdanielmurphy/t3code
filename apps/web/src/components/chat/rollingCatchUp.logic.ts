import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { isLiveSubagentTurnItem } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  workEntryDisplayIndicatesToolFailure,
  workEntryIndicatesToolFailure,
} from "@t3tools/client-runtime/work-log/presentation";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import {
  classifyToolActivity,
  collectToolFilePaths,
  dynamicToolTitle,
} from "@t3tools/shared/toolActivity";
import {
  commandIndicatesFailure,
  compactDynamicToolOutput,
  htmlRenderFromToolItem,
  mcpAppFromToolItem,
  sentMessageFromToolItem,
  toolOutputIndicatesFailure,
} from "@t3tools/shared/toolOutput";

import { m } from "../../i18n/messages";
import type { TimelineEntry, WorkLogEntry } from "../../session-logic";

export type RollingCatchUpCandidateKind = "progress" | "work" | "delegate";

export interface RollingCatchUpCandidate {
  readonly kind: RollingCatchUpCandidateKind;
  readonly text: string;
  readonly updatedAt: string;
}

export const ROLLING_CATCH_UP_MAX_TOTAL_CHARS = 520;
export const ROLLING_CATCH_UP_MAX_LINES = 8;

const MAX_ITEM_CHARS = 300;
const MAX_EARLIER_LINE_CHARS = 150;
const MAX_HEADLINE_IN_GROUP_CHARS = 32;
const COMMAND_OUTPUT_SCAN_LIMIT = 32_768;

const GENERIC_COMMAND_LABELS = new Set([
  "command",
  "ran command",
  "run command",
  "shell",
  "bash",
  "terminal",
  "tool",
  "tool call",
]);

const GENERIC_SUBAGENT_TITLES = new Set(["subagent", "agent", "delegate", "worker", "task"]);

const FORBIDDEN_WORK_ACTIVITY_KINDS = new Set([
  "runtime.error",
  "runtime.warning",
  "context-compaction",
]);

const UNCHECKED_TASK_ITEM_RE = /(?:^|\n)\s*[-*+]\s*\[\s\]\s+\S/u;
const URL_RE = /https?:\/\/\S+/giu;
const FENCED_CODE_BLOCK_RE = /```[\s\S]*?```/gu;
const INLINE_CODE_SPAN_RE = /`[^`\n]*`/gu;

const BENIGN_ZERO_COUNT_RE = /\b0\s+(?:failed|failures?|errors?|warnings?|issues?|problems?)\b/giu;
const BENIGN_NEGATED_FAILURE_RE =
  /\b(?:no|zero|without(?:\s+any)?)\s+(?:failed|failures?|errors?|regressions?|issues?|problems?|blockers?)\b/giu;
const BENIGN_ERROR_TOPIC_RE =
  /\b(?:error|failure)[-_](?:handling|handler|handlers|state|states|boundary|boundaries|message|messages|path|paths|case|cases|test|tests|code|codes|type|types)\b/giu;

const FAILURE_PROSE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:failed|failing|failure|failures|errored|crashed|crash|timed\s+out|timeout|aborted|fatal|panic|panicked|broken|unhandled|segfault|traceback|stack\s*trace|blocked|blocker|rejected|denied|refused|unauthorized|forbidden|rolled\s+back|reverted)\b/iu,
  /(?:^|[\n.;:(\s])(?:error|warning)\s*:/iu,
  /\b(?:an?\s+)?error\s+(?:in|on|at|with|when|while|during|from|occurred|happened|persists?|remains?)\b/iu,
  /\berrors?\s+(?:found|detected|reported|persists?|remain|in|on|during)\b/iu,
  /\b(?:hit|ran\s+into|encountered|saw|got|seeing|found|threw|throwing|returned|has|have)\s+(?:an?\s+)?(?:error|errors|exception|exceptions|regression|regressions|problem|problems|issue|issues|bug|bugs)\b/iu,
  /\b(?:unable\s+to|could\s+not|couldn't|cannot|can't|won't|didn't\s+work|does\s+not\s+work|doesn't\s+work|not\s+working|still\s+failing|went\s+wrong)\b/iu,
  /\bexit(?:ed)?\s+(?:with\s+)?(?:exit\s+)?(?:code|status)\s*[:=]?\s*[1-9]\d*\b/iu,
  /\b(?:AssertionError|TypeError|SyntaxError|ReferenceError|RangeError|ENOENT|EACCES|EPERM|ECONNREFUSED|ETIMEDOUT|NEEDS-YOU)\b/u,
];

const QUESTION_PROSE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:let\s+me\s+know|please\s+(?:confirm|clarify|choose|pick|select|tell\s+me|advise|specify)|which\s+(?:one|option|approach|way)\s+(?:do\s+you|would\s+you|should\s+i)|do\s+you\s+want|would\s+you\s+(?:like|prefer)|should\s+i\s+(?:proceed|continue|go\s+ahead|use|keep|delete|merge|push|run|update))\b/iu,
];

const APPROVAL_PROSE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:approval|approve|permission|authorize|authorization|consent|confirm\s+before|waiting\s+(?:for|on)\s+(?:your|you|approval|confirmation|input|answer|response|decision|sign-?in|login|2fa|otp|credentials)|needs?\s+(?:your|you|approval|confirmation|input|decision|sign-?in|login|action|permission)|sign\s+in|log\s+in|2fa|two-factor|passkey|sudo\s+password|secret\s+(?:card|request|needed|required))\b/iu,
];

const USER_ACTION_PROSE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:action\s+(?:needed|required|item)|your\s+turn|over\s+to\s+you|needs?\s+you\s+to|please\s+(?:review|check|approve|run|open|install|sign|provide|enter|paste|reply|answer|verify|test|complete|update|click|tap|enable|grant|take\s+a\s+look)|(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:check|review|confirm|approve|test|verify|run|open|sign|provide|enter|look|pick|choose|decide|tell)|you(?:'ll|\s+will|\s+need\s+to|\s+should|\s+must|\s+can\s+now)\s+(?:need\s+to|have\s+to|review|approve|confirm|sign\s+in|log\s+in|enter|provide|run|open|click|tap|choose|pick|decide))\b/iu,
];

const HANDOFF_LIFECYCLE_PROSE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:handed\s+off|handing\s+off|handoff\s+(?:brief|ready|complete|created)|switched\s+model|model\s+switched|session\s+(?:rotated|handed\s+off|restarted|interrupted|cancelled|stopped))\b/iu,
];

const COMMAND_OUTPUT_FAILURE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:AssertionError|TypeError|SyntaxError|ReferenceError|RangeError|UnhandledPromiseRejection|FATAL|PANIC)\b/u,
  /(?:^|\n)\s*(?:FAIL|ERROR|ERR!)\s+/u,
  /\b[1-9]\d*\s+failed\b/iu,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function formatItemTimestamp(
  primaryIso: string | undefined,
  itemUpdatedAt: DateTime.Utc | null | undefined,
  itemCompletedAt: DateTime.Utc | null | undefined,
  fallbackIso: string,
): string {
  if (primaryIso !== undefined && primaryIso.trim().length > 0) {
    return primaryIso;
  }
  if (DateTime.isDateTime(itemUpdatedAt)) {
    return DateTime.formatIso(itemUpdatedAt);
  }
  if (DateTime.isDateTime(itemCompletedAt)) {
    return DateTime.formatIso(itemCompletedAt);
  }
  return fallbackIso;
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/(\*\*|__)(.*?)\1/gu, "$2")
    .replace(/~~(.*?)~~/gu, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,;:!?)]|$)/gu, "$1$2")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeContentText(raw: string): string {
  const normalizedLines: Array<{
    readonly text: string;
    readonly heading: boolean;
    readonly listItem: boolean;
  }> = [];

  for (const rawLine of raw.replace(/\r\n?/gu, "\n").split("\n")) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || /^```/u.test(trimmed)) continue;

    const heading = /^#{1,6}\s+/u.test(trimmed);
    const listItem = /^(?:[-*+]|\d+[.)])\s+/u.test(trimmed);
    const strippedPrefix = trimmed
      .replace(/^#{1,6}\s+/u, "")
      .replace(/^>\s*/u, "")
      .replace(/^(?:[-*+]|\d+[.)])\s+/u, "")
      .replace(/^\[[xX]\]\s+/u, "");
    const cleaned = stripInlineMarkdown(strippedPrefix);
    if (cleaned.length > 0) {
      normalizedLines.push({ text: cleaned, heading, listItem });
    }
  }

  if (normalizedLines.length === 0) return "";
  if (normalizedLines.length === 1) return normalizedLines[0]!.text;

  const first = normalizedLines[0]!;
  const rest = normalizedLines.slice(1);
  const joinRest = (items: typeof rest): string => {
    let out = "";
    for (let index = 0; index < items.length; index += 1) {
      const current = items[index]!;
      if (index === 0) {
        out = current.text;
        continue;
      }
      const prev = items[index - 1]!;
      if (/[.!?:;]$/u.test(out)) {
        out = `${out} ${current.text}`;
      } else if (prev.listItem && current.listItem) {
        out = `${out}; ${current.text}`;
      } else {
        out = `${out}. ${current.text}`;
      }
    }
    return out;
  };

  if (
    (first.heading || (first.text.length <= 72 && !/[.!?]$/u.test(first.text))) &&
    !first.listItem
  ) {
    const title = first.text.replace(/[:;\s]+$/u, "");
    const body = joinRest(rest);
    if (title.length > 0 && body.length > 0) {
      return `${title}: ${body}`;
    }
  }

  return joinRest(normalizedLines);
}

export function proseRequiresAttention(rawText: string): boolean {
  if (UNCHECKED_TASK_ITEM_RE.test(rawText)) return true;

  const withoutCodeAndUrls = rawText
    .replace(FENCED_CODE_BLOCK_RE, " ")
    .replace(INLINE_CODE_SPAN_RE, " ")
    .replace(URL_RE, " ");

  if (withoutCodeAndUrls.includes("?")) return true;

  const plainForChecks = normalizeContentText(rawText).replace(URL_RE, " ");
  const sanitizedForFailures = plainForChecks
    .replace(BENIGN_ZERO_COUNT_RE, " ")
    .replace(BENIGN_NEGATED_FAILURE_RE, " ")
    .replace(BENIGN_ERROR_TOPIC_RE, " ");

  if (toolOutputIndicatesFailure(sanitizedForFailures)) return true;
  if (FAILURE_PROSE_PATTERNS.some((pattern) => pattern.test(sanitizedForFailures))) return true;
  if (QUESTION_PROSE_PATTERNS.some((pattern) => pattern.test(plainForChecks))) return true;
  if (APPROVAL_PROSE_PATTERNS.some((pattern) => pattern.test(plainForChecks))) return true;
  if (USER_ACTION_PROSE_PATTERNS.some((pattern) => pattern.test(plainForChecks))) return true;
  if (HANDOFF_LIFECYCLE_PROSE_PATTERNS.some((pattern) => pattern.test(plainForChecks))) return true;

  return false;
}

function commandOutputIndicatesFailure(output: string): boolean {
  const sample = output.slice(0, COMMAND_OUTPUT_SCAN_LIMIT);
  if (toolOutputIndicatesFailure(sample)) return true;
  return COMMAND_OUTPUT_FAILURE_PATTERNS.some((pattern) => pattern.test(sample));
}

export function classifyMessageEntry(
  entry: Extract<TimelineEntry, { readonly kind: "message" }>,
  terminalIds?: ReadonlySet<string>,
): RollingCatchUpCandidate | null {
  if (entry.message.role !== "assistant") return null;
  if (entry.message.streaming) return null;
  if ((entry.message.attachments?.length ?? 0) > 0) return null;

  const item = entry.projectedItem?.item;
  if (item === undefined || item.type !== "assistant_message") return null;
  if (item.streaming === true) return null;
  if (item.status !== "completed") return null;
  if (item.delivery === "async") return null;
  if (item.phase === "final_answer") return null;

  const isKnownCommentary = item.phase === "commentary";
  let isSupersededNonFinal = false;

  if (!isKnownCommentary && entry.attempt?.status === "superseded") {
    if (item.phase === "partial_answer") {
      isSupersededNonFinal = true;
    } else if (item.phase === undefined) {
      const supersededAt = entry.attempt.completedAt;
      const itemCompletedAt = item.completedAt;
      if (
        DateTime.isDateTime(itemCompletedAt) &&
        DateTime.isDateTime(supersededAt) &&
        !DateTime.isLessThan(itemCompletedAt, supersededAt)
      ) {
        isSupersededNonFinal = true;
      }
    }
  }

  // Some providers omit the phase for both progress and the final answer.
  // Another reply in this same run is required before folding unmarked prose.
  const supersededInRun =
    item.phase === undefined &&
    entry.message.runId != null &&
    entry.attempt?.status !== "superseded" &&
    terminalIds?.has(entry.message.id) === false;
  if (!isKnownCommentary && !isSupersededNonFinal && !supersededInRun) return null;

  const rawText = entry.message.text.trim().length > 0 ? entry.message.text : (item.text ?? "");
  if (rawText.trim().length === 0) return null;
  if (proseRequiresAttention(rawText)) return null;

  const text = normalizeContentText(rawText);
  if (text.length === 0) return null;

  return {
    kind: "progress",
    text,
    updatedAt: formatItemTimestamp(
      entry.message.updatedAt,
      item.updatedAt,
      item.completedAt,
      entry.createdAt,
    ),
  };
}

function extractCommandText(
  work: WorkLogEntry,
  payload: Extract<OrchestrationV2TurnItem, { readonly type: "command_execution" }> | undefined,
): string | null {
  const explicitTitle = payload?.title?.trim();
  if (explicitTitle && !GENERIC_COMMAND_LABELS.has(explicitTitle.toLowerCase())) {
    if (proseRequiresAttention(explicitTitle)) return null;
    return normalizeContentText(explicitTitle);
  }

  // Shell arguments and scripts belong in the original work log. A common
  // description also lets a long run of commands share a single summary line.
  if (work.command?.trim() || payload?.input?.trim() || work.rawCommand?.trim()) {
    return m(msg("Ran a command"));
  }

  const label = work.label.trim();
  if (label.length > 0 && !GENERIC_COMMAND_LABELS.has(label.toLowerCase())) {
    if (proseRequiresAttention(label)) return null;
    return normalizeContentText(label);
  }
  return null;
}

function extractWorkText(
  work: WorkLogEntry,
  itemType: OrchestrationV2TurnItem["type"] | undefined,
  payload: OrchestrationV2TurnItem | undefined,
): string | null {
  if (itemType === "command_execution" || itemType === undefined) {
    return extractCommandText(work, payload?.type === "command_execution" ? payload : undefined);
  }

  if (itemType === "file_change") {
    const title = payload?.title?.trim();
    if (title) {
      return proseRequiresAttention(title) ? null : normalizeContentText(title);
    }
    const files =
      work.changedFiles && work.changedFiles.length > 0
        ? work.changedFiles
        : payload?.type === "file_change"
          ? payload.changes?.length
            ? payload.changes.map((change) => change.path)
            : [payload.fileName]
          : [];
    const firstFile = files[0]?.trim();
    if (firstFile) {
      return files.length === 1
        ? m(msg("Edited {file}", { file: firstFile }))
        : m(msg("Edited {file} (+{count} more)", { file: firstFile, count: files.length - 1 }));
    }
    const label = work.label.trim();
    return label.length > 0 ? normalizeContentText(label) : null;
  }

  if (itemType === "file_search") {
    const pattern =
      (payload?.type === "file_search" ? payload.pattern?.trim() : undefined) ||
      work.detail?.trim();
    const title = payload?.title?.trim();
    if (title) {
      return proseRequiresAttention(title) ? null : normalizeContentText(title);
    }
    if (pattern) {
      return m(msg("Searched files for {pattern}", { pattern: normalizeContentText(pattern) }));
    }
    const label = work.label.trim();
    return label.length > 0 ? normalizeContentText(label) : null;
  }

  if (itemType === "web_search") {
    const patterns =
      payload?.type === "web_search" && payload.patterns?.length
        ? payload.patterns.map((pattern) => pattern.trim()).filter(Boolean)
        : [];
    if (patterns.length > 0) {
      return m(msg("Searched the web for {query}", { query: patterns.join(", ") }));
    }
    const detail = work.detail?.trim();
    if (detail) {
      return m(msg("Searched the web for {query}", { query: normalizeContentText(detail) }));
    }
    const title = payload?.title?.trim() || work.label.trim();
    return title.length > 0 ? normalizeContentText(title) : null;
  }

  if (itemType === "dynamic_tool") {
    const dynamicPayload = payload?.type === "dynamic_tool" ? payload : undefined;
    const title = dynamicPayload
      ? dynamicToolTitle(dynamicPayload.toolName, dynamicPayload.input, dynamicPayload.title)
      : undefined;
    if (title) {
      return proseRequiresAttention(title) ? null : normalizeContentText(title);
    }

    const paths = collectToolFilePaths(
      dynamicPayload !== undefined
        ? { input: dynamicPayload.input }
        : isRecord(work.toolData)
          ? work.toolData
          : undefined,
    );
    const action = classifyToolActivity({
      itemType: "dynamic_tool_call",
      data: {
        toolName: dynamicPayload?.toolName ?? work.toolTitle ?? work.label,
        input: dynamicPayload?.input,
        ...(isRecord(work.toolData) ? work.toolData : {}),
      },
    });

    if (action === "read" && paths[0]) {
      return paths.length === 1
        ? m(msg("Read {file}", { file: paths[0] }))
        : m(msg("Read {file} (+{count} more)", { file: paths[0], count: paths.length - 1 }));
    }
    if (action === "file_change" && paths[0]) {
      return paths.length === 1
        ? m(msg("Edited {file}", { file: paths[0] }))
        : m(msg("Edited {file} (+{count} more)", { file: paths[0], count: paths.length - 1 }));
    }
    const label = work.label.trim();
    if (label.length > 0 && !GENERIC_COMMAND_LABELS.has(label.toLowerCase())) {
      return normalizeContentText(label);
    }
    return null;
  }

  return null;
}

function classifyWorkEntry(
  entry: Extract<TimelineEntry, { readonly kind: "work" }>,
): RollingCatchUpCandidate | null {
  const work = entry.entry;
  const payload = work.structuredPayload ?? work.projectedItem?.item;

  // Require explicit completion so live, idle, failed, stopped or unknown entries fail closed.
  if (work.toolLifecycleStatus !== undefined && work.toolLifecycleStatus !== "completed") {
    return null;
  }
  if (payload !== undefined && payload.status !== "completed") {
    return null;
  }
  if (work.toolLifecycleStatus === undefined && payload === undefined) {
    return null;
  }

  if (work.tone !== "tool") return null;
  if (work.requestKind !== undefined || work.questionAnswer !== undefined) return null;
  if (work.sourceActivityKind && FORBIDDEN_WORK_ACTIVITY_KINDS.has(work.sourceActivityKind)) {
    return null;
  }
  if (workEntryIndicatesToolFailure(work) || workEntryDisplayIndicatesToolFailure(work)) {
    return null;
  }

  const itemType = work.itemType ?? payload?.type;

  if (itemType === "command_execution") {
    const cmdPayload = payload?.type === "command_execution" ? payload : undefined;
    if (cmdPayload !== undefined) {
      if (commandIndicatesFailure(cmdPayload)) return null;
      if (
        cmdPayload.exitCode === undefined &&
        cmdPayload.output &&
        commandOutputIndicatesFailure(cmdPayload.output)
      ) {
        return null;
      }
    } else if (work.detail && commandOutputIndicatesFailure(work.detail)) {
      return null;
    }
  } else if (
    itemType === "file_change" ||
    itemType === "file_search" ||
    itemType === "web_search"
  ) {
    if (work.detail && proseRequiresAttention(work.detail)) return null;
  } else if (itemType === "dynamic_tool") {
    const dynamicPayload = payload?.type === "dynamic_tool" ? payload : undefined;
    const toolName = dynamicPayload?.toolName ?? work.toolTitle ?? work.label;
    if (resolveT3McpToolDefinition(toolName) !== null) return null;

    if (dynamicPayload !== undefined) {
      if (htmlRenderFromToolItem(dynamicPayload) !== undefined) return null;
      if (sentMessageFromToolItem(dynamicPayload) !== undefined) return null;
      if (mcpAppFromToolItem(dynamicPayload) !== undefined) return null;
      if (compactDynamicToolOutput(dynamicPayload.output)?.isError === true) return null;
    }

    const action = classifyToolActivity({
      itemType: "dynamic_tool_call",
      data: {
        toolName: toolName ?? undefined,
        input: dynamicPayload?.input,
        ...(isRecord(work.toolData) ? work.toolData : {}),
      },
    });
    if (action === "other") return null;
  } else if (itemType === undefined && payload === undefined && work.command?.trim()) {
    if (work.detail && commandOutputIndicatesFailure(work.detail)) return null;
  } else {
    return null;
  }

  const text = extractWorkText(work, itemType, payload);
  if (!text) return null;

  return {
    kind: "work",
    text,
    updatedAt: formatItemTimestamp(
      undefined,
      payload?.updatedAt,
      payload?.completedAt,
      work.createdAt || entry.createdAt,
    ),
  };
}

function classifyEventEntry(
  entry: Extract<TimelineEntry, { readonly kind: "event" }>,
): RollingCatchUpCandidate | null {
  const item = entry.projectedItem?.item;
  if (item === undefined || item.type !== "subagent") return null;
  if (isLiveSubagentTurnItem(item) || item.status !== "completed") return null;

  // Fail closed if the result was withheld or empty so unverified delegate output never folds.
  const rawResult = item.result?.trim() ?? "";
  if (item.resultOmitted === true && rawResult.length === 0) return null;
  if (rawResult.length === 0) return null;

  if (proseRequiresAttention(rawResult)) return null;
  if (item.progress && proseRequiresAttention(item.progress)) return null;
  if (item.title && proseRequiresAttention(item.title)) return null;

  const cleanedResult = normalizeContentText(rawResult);
  if (cleanedResult.length === 0) return null;

  const rawTitle = item.title?.trim() ? formatSubagentDisplayTitle(item.title.trim()).trim() : "";
  const cleanedTitle =
    rawTitle.length > 0 && !GENERIC_SUBAGENT_TITLES.has(rawTitle.toLowerCase())
      ? normalizeContentText(rawTitle).replace(/[:;\s]+$/u, "")
      : "";

  const text =
    cleanedTitle.length > 0 && !cleanedResult.toLowerCase().startsWith(cleanedTitle.toLowerCase())
      ? `${cleanedTitle}: ${cleanedResult}`
      : cleanedResult;

  return {
    kind: "delegate",
    text,
    updatedAt: formatItemTimestamp(undefined, item.updatedAt, item.completedAt, entry.createdAt),
  };
}

export function classifyRollingCatchUpEntry(entry: TimelineEntry): RollingCatchUpCandidate | null {
  switch (entry.kind) {
    case "message":
      return classifyMessageEntry(entry);
    case "work":
      return classifyWorkEntry(entry);
    case "event":
      return classifyEventEntry(entry);
    case "proposed-plan":
    case "html-render":
    case "sent-message":
    case "mcp-app":
      return null;
    default:
      return null;
  }
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars === 1) return "…";

  let limit = maxChars - 1;
  if (limit > 0 && isHighSurrogate(text.charCodeAt(limit - 1))) {
    limit -= 1;
  }
  const candidate = text.slice(0, limit);

  // Prefer ending cleanly at a sentence boundary near the budget.
  const sentenceFloor = Math.floor(limit * 0.72);
  let sentenceEnd = -1;
  for (let index = candidate.length - 1; index >= sentenceFloor; index -= 1) {
    const ch = candidate[index];
    const next = text[index + 1];
    if ((ch === "." || ch === "!") && (next === undefined || /\s/u.test(next))) {
      sentenceEnd = index + 1;
      break;
    }
  }
  if (sentenceEnd > 0) {
    return candidate.slice(0, sentenceEnd).trim();
  }

  let cut = candidate.length;
  const wordFloor = Math.floor(limit * 0.55);
  const lastSpace = candidate.lastIndexOf(" ");
  if (lastSpace >= wordFloor) {
    cut = lastSpace;
  } else {
    const sepFloor = Math.floor(limit * 0.65);
    const lastSep = Math.max(candidate.lastIndexOf("/"), candidate.lastIndexOf("-"));
    if (lastSep >= sepFloor) {
      cut = lastSep + 1;
    }
  }

  let trimmed = candidate.slice(0, cut).replace(/[\s,;:\-([/]+$/u, "");
  if (trimmed.length === 0) {
    trimmed = candidate.trimEnd();
  }
  if (trimmed.length > 0 && isHighSurrogate(trimmed.charCodeAt(trimmed.length - 1))) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function extractHeadlineAndDetail(text: string): {
  readonly headline: string;
  readonly detail: string;
} {
  const colonMatch = /^([^:]{2,64}):\s+(.+)$/u.exec(text);
  if (colonMatch && !/^https?$/iu.test(colonMatch[1]!.trim())) {
    return {
      headline: colonMatch[1]!.trim(),
      detail: colonMatch[2]!.trim(),
    };
  }

  const sentenceMatch = /^(.+?[.!])\s+(.+)$/u.exec(text);
  if (sentenceMatch && sentenceMatch[1]!.length <= 90) {
    return {
      headline: sentenceMatch[1]!.replace(/[.!]$/u, "").trim(),
      detail: sentenceMatch[2]!.trim(),
    };
  }

  const semiMatch = /^([^;]{2,72});\s+(.+)$/u.exec(text);
  if (semiMatch) {
    return {
      headline: semiMatch[1]!.trim(),
      detail: semiMatch[2]!.trim(),
    };
  }

  return { headline: text, detail: "" };
}

interface NormalizedJob {
  readonly kind: RollingCatchUpCandidateKind;
  readonly fullText: string;
  readonly headline: string;
  readonly detail: string;
  readonly count: number;
  readonly timestampMs: number;
  readonly order: number;
}

function parseTimestampMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function kindWeight(kind: RollingCatchUpCandidateKind): number {
  switch (kind) {
    case "delegate":
      return 1.15;
    case "progress":
      return 1.05;
    case "work":
      return 0.9;
  }
}

function allocateBudgets(
  slots: ReadonlyArray<{ readonly weight: number; readonly maxLength: number }>,
  totalBudget: number,
): number[] {
  const allocations = new Array<number>(slots.length).fill(0);
  const active = new Set<number>(slots.map((_, index) => index));
  let remaining = Math.max(0, totalBudget);

  while (active.size > 0 && remaining > 0) {
    let weightSum = 0;
    for (const index of active) {
      weightSum += slots[index]!.weight;
    }
    if (weightSum <= 0) break;

    let lockedAny = false;
    const toLock: number[] = [];
    for (const index of active) {
      const slot = slots[index]!;
      const share = Math.floor((remaining * slot.weight) / weightSum);
      if (slot.maxLength <= share) {
        toLock.push(index);
      }
    }
    for (const index of toLock) {
      const slot = slots[index]!;
      allocations[index] = slot.maxLength;
      remaining -= slot.maxLength;
      active.delete(index);
      lockedAny = true;
    }

    if (!lockedAny) {
      const orderedActive = [...active];
      for (const index of orderedActive) {
        const slot = slots[index]!;
        const share = Math.min(slot.maxLength, Math.floor((remaining * slot.weight) / weightSum));
        allocations[index] = share;
      }
      let used = 0;
      for (const index of orderedActive) used += allocations[index]!;
      let leftover = remaining - used;

      // Distribute rounding remainder to the newest slots first.
      for (let cursor = orderedActive.length - 1; cursor >= 0 && leftover > 0; cursor -= 1) {
        const index = orderedActive[cursor]!;
        if (allocations[index]! < slots[index]!.maxLength) {
          allocations[index] = allocations[index]! + 1;
          leftover -= 1;
        }
      }
      break;
    }
  }

  return allocations;
}

function formatGroupedEarlierLine(
  earlierJobs: ReadonlyArray<NormalizedJob>,
  budget: number,
): string {
  const totalCount = earlierJobs.reduce((sum, job) => sum + job.count, 0);
  const prefix = m(msg("Earlier ({count}): ", { count: totalCount }));
  if (budget <= prefix.length + 3) {
    return truncateText(m(msg("Earlier ({count} updates)", { count: totalCount })), budget);
  }

  const moreSuffix = (count: number) => (count > 0 ? m(msg(" (+{count} more)", { count })) : "");

  const uniqueHeadlines: string[] = [];
  const seen = new Set<string>();
  for (const job of earlierJobs) {
    const short = truncateText(job.headline, MAX_HEADLINE_IN_GROUP_CHARS);
    const key = short.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueHeadlines.push(short);
    }
  }

  const chosen: string[] = [];
  let coveredCount = 0;
  for (let index = 0; index < earlierJobs.length; index += 1) {
    const job = earlierJobs[index]!;
    const snippet = truncateText(job.headline, MAX_HEADLINE_IN_GROUP_CHARS);
    if (chosen.some((existing) => existing.toLowerCase() === snippet.toLowerCase())) {
      coveredCount += job.count;
      continue;
    }

    const remainingAfter = totalCount - (coveredCount + job.count);
    const suffix = moreSuffix(remainingAfter);
    const candidate = `${prefix}${[...chosen, snippet].join(", ")}${suffix}`;
    if (candidate.length <= budget) {
      chosen.push(snippet);
      coveredCount += job.count;
    } else {
      break;
    }
  }

  if (chosen.length === 0) {
    const first = uniqueHeadlines[0] ?? "";
    const remainingAfter = Math.max(0, totalCount - (earlierJobs[0]?.count ?? 1));
    const suffix = moreSuffix(remainingAfter);
    const roomForFirst = budget - prefix.length - suffix.length;
    if (roomForFirst >= 10 && first.length > 0) {
      return `${prefix}${truncateText(first, roomForFirst)}${suffix}`;
    }
    return truncateText(`${prefix}${first}`, budget);
  }

  const remaining = Math.max(0, totalCount - coveredCount);
  const suffix = moreSuffix(remaining);
  return truncateText(`${prefix}${chosen.join(", ")}${suffix}`, budget);
}

function formatIndividualJobLine(job: NormalizedJob, budget: number): string {
  const suffix = job.count > 1 ? ` (×${job.count})` : "";
  const fullWithCount = `${job.fullText}${suffix}`;
  if (fullWithCount.length <= budget) {
    return fullWithCount;
  }

  const contentBudget = Math.max(1, budget - suffix.length);
  if (job.detail.length > 0 && job.headline.length + 2 < contentBudget) {
    const detailRoom = contentBudget - job.headline.length - 2;
    if (detailRoom >= 14) {
      return `${job.headline}: ${truncateText(job.detail, detailRoom)}${suffix}`;
    }
    return `${truncateText(job.headline, contentBudget)}${suffix}`;
  }

  return `${truncateText(job.fullText, contentBudget)}${suffix}`;
}

export function summarizeRollingCatchUp(
  updates: ReadonlyArray<RollingCatchUpCandidate>,
): ReadonlyArray<string> {
  if (updates.length === 0) return [];

  const prepared: Array<NormalizedJob> = [];
  for (let index = 0; index < updates.length; index += 1) {
    const update = updates[index]!;
    const fullText = normalizeContentText(update.text);
    if (fullText.length === 0) continue;
    const { headline, detail } = extractHeadlineAndDetail(fullText);
    prepared.push({
      kind: update.kind,
      fullText,
      headline,
      detail,
      count: 1,
      timestampMs: parseTimestampMs(update.updatedAt),
      order: index,
    });
  }

  if (prepared.length === 0) return [];

  prepared.sort((left, right) => {
    const bothValid = !Number.isNaN(left.timestampMs) && !Number.isNaN(right.timestampMs);
    if (bothValid && left.timestampMs !== right.timestampMs) {
      return left.timestampMs - right.timestampMs;
    }
    return left.order - right.order;
  });

  // Deduplicate identical normalized updates while keeping the most recent position and count.
  const byText = new Map<string, NormalizedJob>();
  for (const job of prepared) {
    const key = job.fullText.toLowerCase();
    const previous = byText.get(key);
    if (previous) byText.delete(key);
    byText.set(key, previous ? { ...job, count: previous.count + 1 } : job);
  }
  const deduped = [...byText.values()];

  const hasOverflow = deduped.length > ROLLING_CATCH_UP_MAX_LINES;
  const recentLimit = hasOverflow ? ROLLING_CATCH_UP_MAX_LINES - 1 : ROLLING_CATCH_UP_MAX_LINES;
  const earlierJobs = hasOverflow ? deduped.slice(0, deduped.length - recentLimit) : [];
  const recentJobs = hasOverflow ? deduped.slice(deduped.length - recentLimit) : deduped;

  const slotDescriptors: Array<{ readonly weight: number; readonly maxLength: number }> = [];
  if (earlierJobs.length > 0) {
    slotDescriptors.push({ weight: 2.4, maxLength: MAX_EARLIER_LINE_CHARS });
  }
  for (let index = 0; index < recentJobs.length; index += 1) {
    const job = recentJobs[index]!;
    const recencyWeight = recentJobs.length <= 1 ? 1 : 1 + 0.9 * (index / (recentJobs.length - 1));
    const countSuffixLen = job.count > 1 ? ` (×${job.count})`.length : 0;
    slotDescriptors.push({
      weight: recencyWeight * kindWeight(job.kind),
      maxLength: Math.min(MAX_ITEM_CHARS, job.fullText.length + countSuffixLen),
    });
  }

  const lineCount = slotDescriptors.length;
  const newlineBudget = Math.max(0, lineCount - 1);
  const allocations = allocateBudgets(
    slotDescriptors,
    ROLLING_CATCH_UP_MAX_TOTAL_CHARS - newlineBudget,
  );

  const lines: string[] = [];
  let slotCursor = 0;
  if (earlierJobs.length > 0) {
    const line = formatGroupedEarlierLine(earlierJobs, allocations[slotCursor]!);
    if (line.length > 0) lines.push(line);
    slotCursor += 1;
  }
  for (const job of recentJobs) {
    const line = formatIndividualJobLine(job, allocations[slotCursor]!);
    if (line.length > 0) lines.push(line);
    slotCursor += 1;
  }

  // Final defensive clamp guaranteeing the fixed total length invariant.
  while (lines.length > 0 && lines.join("\n").length > ROLLING_CATCH_UP_MAX_TOTAL_CHARS) {
    const excess = lines.join("\n").length - ROLLING_CATCH_UP_MAX_TOTAL_CHARS;
    const longestIndex = lines.reduce(
      (best, line, index) => (line.length > lines[best]!.length ? index : best),
      0,
    );
    const target = lines[longestIndex]!;
    const nextMax = Math.max(1, target.length - excess);
    lines[longestIndex] = truncateText(target, nextMax);
    if (lines[longestIndex]!.length >= target.length) break;
  }

  return lines;
}
