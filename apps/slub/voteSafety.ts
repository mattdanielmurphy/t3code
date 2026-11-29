import type * as Schema from "effect/Schema";
import { ClientSettingsSchema, ServerSettings } from "@t3tools/contracts/settings";
import { isSecretSettingKey } from "./settingDefaults.ts";

const fields: Readonly<Record<string, Schema.Top>> = {
  ...(ServerSettings.fields as Readonly<Record<string, Schema.Top>>),
  ...(ClientSettingsSchema.fields as Readonly<Record<string, Schema.Top>>),
};

const MAX_VALUE_JSON = 2048;

interface AstNode {
  readonly _tag: string;
  readonly checks?: ReadonlyArray<{
    readonly annotations?: {
      readonly representation?: {
        readonly id?: unknown;
        readonly payload?: { readonly source?: unknown };
      };
    };
  }>;
  readonly literal?: unknown;
  readonly types?: ReadonlyArray<AstNode>;
  readonly elements?: ReadonlyArray<AstNode>;
  readonly rest?: ReadonlyArray<AstNode>;
  readonly propertySignatures?: ReadonlyArray<{ readonly type: AstNode }>;
  readonly indexSignatures?: ReadonlyArray<unknown>;
}

/** Strings a pattern pins down to a clock time. Any other pattern could still admit typed text. */
const CLOCK_TIME_PATTERNS: ReadonlySet<unknown> = new Set(["^([01]\\d|2[0-3]):[0-5]\\d$"]);

function isClockTime(node: AstNode): boolean {
  const patterns = (node.checks ?? []).filter(
    (check) => check.annotations?.representation?.id === "effect/schema/isPattern",
  );
  return (
    patterns.length > 0 &&
    patterns.every((check) =>
      CLOCK_TIME_PATTERNS.has(check.annotations?.representation?.payload?.source),
    )
  );
}

/**
 * True when every value the node accepts is a boolean, a number, an enum literal, a
 * pattern-constrained string such as a clock time, or a structure of those. A plain string may
 * be anything the person typed, so it is never safe.
 */
function isStructuredAst(node: AstNode): boolean {
  switch (node._tag) {
    case "Boolean":
    case "Number":
    case "Literal":
    case "Null":
    case "Undefined":
      return true;
    case "String":
      return isClockTime(node);
    case "Union":
      return (node.types ?? []).every(isStructuredAst);
    case "Arrays":
      return [...(node.elements ?? []), ...(node.rest ?? [])].every(isStructuredAst);
    case "Objects":
      // A record's keys are whatever names the person chose, such as project paths.
      if ((node.indexSignatures ?? []).length > 0) return false;
      return (node.propertySignatures ?? []).every((signature) => isStructuredAst(signature.type));
    default:
      return false;
  }
}

/** Whether a setting's value may leave the machine in a vote: never a credential or free text. */
export function settingValueIsVoteSafe(key: string): boolean {
  if (isSecretSettingKey(key)) return false;
  const field = fields[key];
  return field !== undefined && isStructuredAst(field.ast as unknown as AstNode);
}

/** What a vote carries: the value for a safe setting, otherwise nothing but the key. */
export function voteValueFor(key: string, value: unknown): { readonly value?: unknown } {
  if (!settingValueIsVoteSafe(key)) return {};
  const json = JSON.stringify(value ?? null);
  return json !== undefined && json.length <= MAX_VALUE_JSON
    ? { value: JSON.parse(json) as unknown }
    : {};
}

export function isKnownSettingKey(key: string): boolean {
  return Object.hasOwn(fields, key);
}
