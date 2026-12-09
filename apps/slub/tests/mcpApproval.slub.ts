import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { EnvironmentHttpApi } from "@t3tools/contracts";
import * as CloudLink from "../../server/src/cloud/CloudLink.ts";
import * as Config from "../../server/src/config.ts";
import * as Environment from "../../server/src/environment/ServerEnvironment.ts";
import * as Auth from "../../server/src/auth/EnvironmentAuth.ts";
import * as OAuth from "../../server/src/auth/McpOAuth.ts";
import * as OAuthHttp from "../../server/src/auth/mcpOAuthHttp.ts";
import * as Secrets from "../../server/src/auth/ServerSecretStore.ts";
import * as Sqlite from "../../server/src/persistence/Sqlite.ts";
import * as Policy from "../../server/src/policy/ManagedPolicy.ts";
import * as Settings from "../../server/src/serverSettings.ts";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as Etag from "effect/http/Etag";
import * as Schema from "effect/Schema";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";

class TestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.mcpOAuth) {}
const hostname = "slub-tunnel.example";
const origin = `https://${hostname}`;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const services = Auth.layer.pipe(
  Layer.provideMerge(Environment.layer),
  Layer.provide(Policy.layerTest()),
  Layer.provide(Sqlite.layerMemory),
  Layer.provideMerge(Secrets.layer),
  Layer.provide(Config.layerTest(process.cwd(), { prefix: "slub-mcp-approval-" })),
);

it.live("offers scoped approval codes and keeps ChatGPT approval on the linked tunnel", () =>
  Effect.gen(function* () {
    const env = yield* Environment.ServerEnvironment;
    const { capabilities } = yield* env.getDescriptor;
    expect(capabilities.mcpApprovalCodes).toBe(true);
    expect.soft(capabilities.mcpHostedApproval).toBe(false);
    const auth = yield* Auth.EnvironmentAuth;
    const issued = yield* auth.issuePairingCredential({ access: "read-only" });
    expect(issued.access).toBe("read-only");
    expect(issued.credential.length > 0).toBe(true);

    const routes = HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(OAuthHttp.layer),
      Layer.provide(OAuth.layer),
      Layer.provide(Settings.layerTest({ linkedEnvironmentsEnabled: true })),
      Layer.provide(
        Layer.mock(CloudLink.CloudLink)({
          linkState: () =>
            Effect.succeed({
              linked: true,
              linkRevoked: false,
              cloudUserId: "test-owner",
              tunnelHostname: hostname,
              relayUrl: null,
              relayIssuer: null,
              publishAgentActivity: false,
            }),
        }),
      ),
      Layer.provide(HttpPlatform.layer),
      Layer.provide(Etag.layerWeak),
    );
    const context = yield* Effect.context<
      Exclude<Layer.Services<typeof routes>, HttpRouter.HttpRouter> | SecureRandom.SecureRandom
    >();
    const web = HttpRouter.toWebHandler(routes.pipe(Layer.provide(Layer.succeedContext(context))), {
      disableLogger: true,
    });
    yield* Effect.addFinalizer(() => Effect.promise(() => web.dispose()));
    const request = (path: string, init?: RequestInit) =>
      Effect.promise(() =>
        web.handler(
          new Request(`http://127.0.0.1${path}`, {
            ...init,
            headers: { host: hostname, "x-forwarded-proto": "https", ...init?.headers },
          }),
          Context.make(SecureRandom.SecureRandom, Context.get(context, SecureRandom.SecureRandom)),
        ),
      );
    const callback = "https://chatgpt.example/callback";
    const registered = yield* request("/oauth/mcp/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: yield* encodeJson({
        client_name: "ChatGPT",
        redirect_uris: [callback],
      }),
    });
    const client = yield* Effect.promise(() => registered.json() as Promise<{ client_id: string }>);
    const query = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: callback,
      code_challenge_method: "S256",
      code_challenge: "a".repeat(43),
      state: "test-state",
      resource: `${origin}/mcp`,
    });
    const response = yield* request(`/oauth/mcp/authorize?${query}`);
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.status).toBeLessThan(400);
    const location = new URL(response.headers.get("location")!, origin);
    expect(location.origin + location.pathname).toBe(origin + "/connect-agent");
    expect(location.search === "?" + query.toString()).toBe(true);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      services.pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
    ),
  ),
);
