// @effect-diagnostics nodeBuiltinImport:off -- Slub overlay code that edits this checkout's own files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
} from "@t3tools/contracts/settings";
import {
  SlubDefaultsError,
  type SlubDefaultsInfo,
  type SlubPromoteDefaultInput,
  type SlubPromoteDefaultResult,
} from "./defaultsContract.ts";
import { formatDefaultValue, isSecretSettingKey, jsonEqual } from "./settingDefaults.ts";

const OWNER_FILE = ".slub/owner.json";
const DEFAULTS_PATH = "apps/slub/defaults.json";
const LOG_PATH = "apps/slub/DEFAULTS_LOG.md";
const GIT_TIMEOUT_MS = 30_000;

type JsonRecord = Record<string, unknown>;

function readJsonRecord(path: string): JsonRecord | undefined {
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonRecord)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The slub-code checkout this machine promotes defaults into, or undefined for everyone else.
 * Only a machine whose `~/.slub/owner.json` names a checkout that holds defaults.json qualifies.
 */
export function resolveOwnerRepo(homeDir: string = NodeOS.homedir()): string | undefined {
  const owner = readJsonRecord(NodePath.join(homeDir, OWNER_FILE));
  const repo = owner?.repo;
  if (typeof repo !== "string" || !NodePath.isAbsolute(repo)) return undefined;
  return NodeFS.existsSync(NodePath.join(repo, DEFAULTS_PATH)) ? repo : undefined;
}

export function readLiveDefaults(repo: string): JsonRecord {
  return readJsonRecord(NodePath.join(repo, DEFAULTS_PATH)) ?? {};
}

export function readSlubDefaultsInfo(homeDir?: string): SlubDefaultsInfo {
  const repo = resolveOwnerRepo(homeDir);
  return repo === undefined
    ? { owner: false, defaults: {} }
    : { owner: true, defaults: readLiveDefaults(repo) };
}

const serverFields = ServerSettings.fields as Readonly<Record<string, Schema.Top>>;
const clientFields = ClientSettingsSchema.fields as Readonly<Record<string, Schema.Top>>;
const compiledDefaults: Readonly<Record<string, unknown>> = {
  ...DEFAULT_SERVER_SETTINGS,
  ...DEFAULT_CLIENT_SETTINGS,
};

const decodeServer = Schema.decodeUnknownSync(ServerSettings);
const decodeClient = Schema.decodeUnknownSync(ClientSettingsSchema);

/** The value as the settings schema decodes it, or a message saying why it is not allowed. */
export function validateDefault(
  key: string,
  value: unknown,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string } {
  if (isSecretSettingKey(key)) return { ok: false, message: `${key} holds credentials.` };
  const isServer = Object.hasOwn(serverFields, key);
  if (!isServer && !Object.hasOwn(clientFields, key)) {
    return { ok: false, message: `${key} is not a setting.` };
  }
  try {
    const decoded = (isServer ? decodeServer : decodeClient)({ [key]: value }) as JsonRecord;
    const canonical: unknown = JSON.parse(JSON.stringify(decoded[key] ?? null));
    return { ok: true, value: canonical };
  } catch (cause) {
    return {
      ok: false,
      message: `${key} does not accept that value: ${cause instanceof Error ? cause.message.split("\n")[0] : String(cause)}`,
    };
  }
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function logLine(now: Date, key: string, previous: unknown, next: unknown): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return `- ${stamp} · ${key} · ${formatDefaultValue(key, previous)} → ${formatDefaultValue(key, next)}\n`;
}

const LOG_HEADER =
  "# Slub defaults log\n\nEvery change made with Make this the default, newest last. Promote the old value again to undo one.\n\n";

type GitResult = { readonly ok: boolean; readonly output: string };

function git(repo: string, args: ReadonlyArray<string>): Promise<GitResult> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "git",
      ["-C", repo, ...args],
      { timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`.trim();
        resolve({ ok: error === null, output: error === null ? output : output || error.message });
      },
    );
  });
}

function writeFileAtomically(path: string, contents: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  NodeFS.writeFileSync(temporary, contents);
  NodeFS.renameSync(temporary, path);
}

// Two promotions at once would interleave their read-modify-write of defaults.json.
let queue: Promise<unknown> = Promise.resolve();

/** Records `value` as Slub's default for `key`, commits just the two files and tries to push. */
export function promoteDefault(
  input: SlubPromoteDefaultInput,
  options: { readonly homeDir?: string; readonly now?: Date; readonly push?: boolean } = {},
): Promise<SlubPromoteDefaultResult> {
  const run = async (): Promise<SlubPromoteDefaultResult> => {
    const repo = resolveOwnerRepo(options.homeDir);
    if (repo === undefined) {
      throw new SlubDefaultsError({ message: "This machine is not the Slub owner." });
    }
    const checked = validateDefault(input.key, input.value);
    if (!checked.ok) throw new SlubDefaultsError({ message: checked.message });

    const live = readLiveDefaults(repo);
    const previous = Object.hasOwn(live, input.key) ? live[input.key] : compiledDefaults[input.key];
    if (jsonEqual(previous, checked.value)) {
      return {
        changed: false,
        key: input.key,
        defaults: live,
        committed: false,
        pushed: false,
      };
    }

    const defaults = { ...live, [input.key]: checked.value };
    const defaultsFile = NodePath.join(repo, DEFAULTS_PATH);
    const logFile = NodePath.join(repo, LOG_PATH);
    try {
      writeFileAtomically(defaultsFile, `${JSON.stringify(defaults, null, 2)}\n`);
      const existingLog = NodeFS.existsSync(logFile)
        ? NodeFS.readFileSync(logFile, "utf8")
        : LOG_HEADER;
      writeFileAtomically(
        logFile,
        `${existingLog}${existingLog.endsWith("\n") ? "" : "\n"}${logLine(options.now ?? new Date(), input.key, previous, checked.value)}`,
      );
    } catch (cause) {
      throw new SlubDefaultsError({
        message: `Could not write the defaults files: ${cause instanceof Error ? cause.message : String(cause)}`,
      });
    }

    const files = [DEFAULTS_PATH, LOG_PATH];
    const summary = formatDefaultValue(input.key, checked.value);
    // `add` is what lets a brand-new log file be named in `commit -- <paths>`; the pathspec
    // keeps every other staged or modified file in a shared checkout out of this commit.
    const added = await git(repo, ["add", "--", ...files]);
    const commit = added.ok
      ? await git(repo, [
          "commit",
          "-m",
          `chore(slub): default ${input.key} → ${summary}`,
          "--",
          ...files,
        ])
      : added;
    if (!commit.ok) {
      return {
        changed: true,
        key: input.key,
        defaults,
        committed: false,
        pushed: false,
        commitError: commit.output,
      };
    }
    if (options.push === false) {
      return { changed: true, key: input.key, defaults, committed: true, pushed: false };
    }
    const push = await git(repo, ["push"]);
    return {
      changed: true,
      key: input.key,
      defaults,
      committed: true,
      pushed: push.ok,
      ...(push.ok ? {} : { pushError: push.output }),
    };
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

const isDefaultsError = Schema.is(SlubDefaultsError);

/** The server method: validates, writes, commits and pushes, failing with `SlubDefaultsError`. */
export const promoteDefaultEffect = Effect.fn("SlubDefaults.promoteDefault")(function* (
  input: SlubPromoteDefaultInput,
) {
  return yield* Effect.tryPromise({
    try: () => promoteDefault(input),
    catch: (cause) =>
      isDefaultsError(cause)
        ? cause
        : new SlubDefaultsError({
            message: cause instanceof Error ? cause.message : String(cause),
          }),
  });
});

export const slubDefaultsInfoEffect = Effect.fn("SlubDefaults.info")(function* () {
  return yield* Effect.sync(() => readSlubDefaultsInfo());
});
