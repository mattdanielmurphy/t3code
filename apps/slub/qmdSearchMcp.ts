import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as McpToolAccess from "../server/src/mcp/McpToolAccess.ts";
import * as Invocation from "../server/src/mcp/McpInvocationContext.ts";
import * as ProcessRunner from "../server/src/processRunner.ts";
import { ServerConfig } from "../server/src/config.ts";

const query = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512));
const collection = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/));
const hit = Schema.Struct({ file: Schema.String, title: Schema.String });
const readHits = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(hit)));

export const QmdSearchToolkit = Toolkit.make(
  Tool.make("t3_qmd_search", {
    description:
      "Search the Markdown folders selected on this Slub Code host. Returns matching document paths and titles. Use collection to narrow the query when you know its name.",
    parameters: Schema.Struct({ query, collection: Schema.optionalKey(collection) }),
    success: Schema.Struct({ matches: Schema.Array(hit) }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [Invocation.McpInvocationContext],
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);

const indexArgs = ["--index", "slub-code"] as const;
const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message });

const makeSearch = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const config = yield* ServerConfig;
  const delimiter = platform === "win32" ? ";" : ":";
  const bin = platform === "win32" ? `${home}\\.bun\\bin` : `${home}/.bun/bin`;
  const path = [
    bin,
    env.PATH,
    ...(platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : []),
  ]
    .filter(Boolean)
    .join(delimiter);
  const run = (command: string, args: ReadonlyArray<string>, timeout: Duration.Input) =>
    runner.run({
      command,
      args,
      cwd: home,
      timeout,
      env: { ...env, PATH: path },
      maxOutputBytes: 65_536,
    });
  const setup = yield* Effect.cachedWithTTL(
    Effect.gen(function* () {
      const available = (command: string) =>
        run(command, ["--version"], "5 seconds").pipe(
          Effect.map((result) => result.code === 0),
          Effect.orElseSucceed(() => false),
        );
      if (yield* available("qmd")) return true;
      if (!(yield* available("node")) || !(yield* available("bun"))) return false;
      const install = yield* run(
        "bun",
        ["install", "--global", "@tobilu/qmd@2.9.0"],
        "45 seconds",
      ).pipe(Effect.option);
      return install._tag === "Some" && install.value.code === 0 && (yield* available("qmd"));
    }),
    "5 minutes",
  );
  const refresh = yield* Effect.cachedWithTTL(
    run("qmd", [...indexArgs, "update"], "30 seconds").pipe(Effect.ignore),
    "2 hours",
  );
  if (config.mode === "desktop") {
    // Provision the desktop host without delaying first paint or indexing unselected folders.
    yield* setup.pipe(
      Effect.flatMap((installed) => (installed ? refresh : Effect.void)),
      Effect.forkScoped,
    );
  }
  return Effect.fn("Slub.qmdSearch")(function* (input: {
    readonly query: string;
    readonly collection?: string;
  }) {
    const caller = yield* Invocation.McpInvocationContext;
    if (caller.client !== undefined) {
      return yield* failure("Local document search is available to agents running on this host.");
    }
    const text = input.query.trim();
    if (!text) return { matches: [] };
    if (!(yield* setup))
      return yield* failure(
        "Local note search needs Node.js, Bun and QMD on this computer. Check all three. This does not affect chat sign-in. You can read a known file directly.",
      );
    yield* refresh;
    const result = yield* run(
      "qmd",
      [
        ...indexArgs,
        "search",
        "--format",
        "json",
        "-n",
        "8",
        ...(input.collection === undefined ? [] : ["-c", input.collection]),
        "--",
        text,
      ],
      "10 seconds",
    ).pipe(Effect.mapError(() => failure("QMD search could not run on this host.")));
    if (result.code !== 0) {
      return yield* failure(
        "Local note search failed. Check selected folders with qmd --index slub-code collection list. Only add folders the user has chosen.",
      );
    }
    return yield* Effect.try({
      try: () => ({ matches: readHits(result.stdout).slice(0, 8) }),
      catch: () => failure("QMD returned a result Slub could not read."),
    });
  });
});

export const layer = McpToolAccess.toLayer(
  QmdSearchToolkit,
  makeSearch.pipe(Effect.map((search) => ({ t3_qmd_search: McpToolAccess.readsAsCaller(search) }))),
);
