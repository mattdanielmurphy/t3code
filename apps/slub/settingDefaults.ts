// Pure helpers shared by the server, the web client and the tests: no Node or DOM imports.

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<JsonValue>
  | { readonly [key: string]: JsonValue };

export const REDACTED = "<redacted>";

/** Top-level settings that hold credentials or credential-bearing records. */
const WHOLE_VALUE_SECRET_KEYS = new Set([
  "providers",
  "providerInstances",
  "usageLimitSources",
  "textGenerators",
  "cloudSpeechCredentials",
  "easDeviceHosts",
  "simlockDeviceHosts",
  "deviceHosts",
  "sourceControlHosts",
]);

const SECRET_NAME =
  /secret|token|password|passphrase|credential|api[-_]?key|authorization|private/i;

/** A setting that must never be logged, voted on, or promoted to a default. */
export function isSecretSettingKey(key: string): boolean {
  return WHOLE_VALUE_SECRET_KEYS.has(key) || SECRET_NAME.test(key);
}

/** The value with every credential replaced by a placeholder, safe to write to a log. */
export function redactSettingValue(key: string, value: unknown): unknown {
  if (isSecretSettingKey(key)) return REDACTED;
  return redactDeep(value);
}

function redactDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  // A stored secret travels as { value, redacted } or an environment variable flagged sensitive.
  if (
    typeof record.value === "string" &&
    ("redacted" in record || "valueRedacted" in record || record.sensitive === true)
  ) {
    return { ...record, value: REDACTED };
  }
  return Object.fromEntries(
    Object.entries(record).map(([name, inner]) => [
      name,
      SECRET_NAME.test(name) && inner !== null && inner !== undefined && inner !== ""
        ? REDACTED
        : redactDeep(inner),
    ]),
  );
}

export function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => jsonEqual(item, b[index]))
    );
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    // An absent key and an explicit undefined are the same setting.
    if (!jsonEqual(left[key], right[key])) return false;
  }
  return true;
}

function humanize(literal: string): string {
  const spaced = literal
    .replace(/[-_]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return spaced.length === 0 ? literal : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function snoozeSummary(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const parts = value.flatMap((preset: unknown) => {
    if (preset === null || typeof preset !== "object") return [];
    const item = preset as { kind?: unknown; minutes?: unknown; day?: unknown; time?: unknown };
    if (item.kind === "after" && typeof item.minutes === "number") {
      const minutes = item.minutes;
      if (minutes % 1440 === 0) return [`${minutes / 1440} d`];
      if (minutes % 60 === 0) return [`${minutes / 60} h`];
      return [`${minutes} min`];
    }
    if (item.kind === "at" && typeof item.day === "string" && typeof item.time === "string") {
      return [`${item.day} ${item.time}`];
    }
    return [];
  });
  return parts.length === 0 ? "none" : parts.join(", ");
}

const KEY_FORMATTERS: Record<string, (value: unknown) => string | undefined> = {
  snoozePresets: snoozeSummary,
};

const MAX_TEXT = 36;

/** A value as the "Default: …" tooltip shows it: short, readable, never a raw dump. */
export function formatDefaultValue(key: string, value: unknown): string {
  if (isSecretSettingKey(key)) return REDACTED;
  const custom = KEY_FORMATTERS[key]?.(value);
  if (custom !== undefined) return custom;
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (value.length === 0) return "Empty";
    // Short single-word values are enum literals; anything else is the user's own text.
    if (/^[a-z][a-zA-Z0-9]*(?:[-_][a-zA-Z0-9]+)*$/.test(value) && value.length <= 24) {
      return humanize(value);
    }
    return value.length > MAX_TEXT ? `“${value.slice(0, MAX_TEXT - 1)}…”` : `“${value}”`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    if (value.length <= 3 && value.every((item) => typeof item !== "object" || item === null)) {
      return value.map((item) => formatDefaultValue(key, item)).join(", ");
    }
    return `${value.length} items`;
  }
  const count = Object.keys(value as object).length;
  return count === 0 ? "None" : `${count} ${count === 1 ? "setting" : "settings"}`;
}

export interface SettingChange {
  readonly at: string;
  readonly key: string;
  readonly from: unknown;
  readonly to: unknown;
}

/** One entry per top-level setting whose value differs, with credentials already redacted. */
export function diffSettings(
  before: unknown,
  after: unknown,
  at: string = new Date().toISOString(),
): ReadonlyArray<SettingChange> {
  if (
    before === null ||
    typeof before !== "object" ||
    after === null ||
    typeof after !== "object"
  ) {
    return [];
  }
  const previous = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  const changes: Array<SettingChange> = [];
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (jsonEqual(previous[key], next[key])) continue;
    changes.push({
      at,
      key,
      from: redactSettingValue(key, previous[key]),
      to: redactSettingValue(key, next[key]),
    });
  }
  return changes;
}
