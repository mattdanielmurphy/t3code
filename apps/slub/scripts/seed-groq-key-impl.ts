// @effect-diagnostics nodeBuiltinImport:off -- Tooling script, loaded through Vite SSR so the Slub overlay edits apply.
// Excluded from tsconfig: it pulls in upstream server sources that need a newer lib than the web config, and
// type checking reads upstream contracts without the Groq edits.
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as NetService from "@t3tools/shared/Net";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ServerSecretStore from "../../server/src/auth/ServerSecretStore.ts";
import * as ServerConfig from "../../server/src/config.ts";
import { resolveCliAuthConfig } from "../../server/src/cli/config.ts";
import * as ManagedPolicy from "../../server/src/policy/ManagedPolicy.ts";
import * as SecretResolver from "../../server/src/secrets/SecretResolver.ts";
import * as ServerSettings from "../../server/src/serverSettings.ts";
import * as CloudSpeech from "../../server/src/speech/CloudSpeech.ts";

const serverRequire = NodeModule.createRequire(
  NodePath.join(import.meta.dirname, "../../server/package.json"),
);
const loadNode = (name: string) => import(serverRequire.resolve(`@effect/platform-node/${name}`));

/** Saves the key through CloudSpeech.setKey (the store Settings → Voice writes) and returns which providers are configured. */
export async function seed(input: {
  readonly key: string;
  readonly baseDir?: string;
  /** Any cloud speech provider; Groq by default. */
  readonly provider?: string;
}) {
  const baseDir = input.baseDir ?? NodePath.join(NodeOS.homedir(), ".t3");
  const [NodeServices, NodeCrypto] = await Promise.all([
    loadNode("NodeServices"),
    loadNode("NodeCrypto"),
  ]);
  const runtime = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NetService.layer);
  const program = Effect.gen(function* () {
    const config = yield* resolveCliAuthConfig({ baseDir: Option.some(baseDir) }, Option.none(), {
      quietLogs: true,
    });
    const settings = ServerSettings.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ServerSecretStore.layer,
          // Saving a credential only needs history reads; never migrate or write the live database.
          NodeSqliteClient.layer({
            filename: config.dbPath,
            readonly: true,
            readerWorker: false,
            writerWorker: false,
          }),
          ManagedPolicy.layer,
        ),
      ),
    );
    const cloudLayer = CloudSpeech.layer.pipe(
      Layer.provide(SecretResolver.layer),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(settings),
      Layer.provide(ServerConfig.layer(config)),
    );
    return yield* Effect.gen(function* () {
      const cloud = yield* CloudSpeech.CloudSpeech;
      // The cast widens the provider: type checking reads upstream's contracts, which lack Groq and Deepgram.
      yield* cloud.setKey((input.provider ?? "groq") as "openai", Redacted.make(input.key));
      return yield* cloud.configured;
    }).pipe(Effect.provide(cloudLayer));
  });
  return Effect.runPromise(program.pipe(Effect.provide(runtime)));
}
