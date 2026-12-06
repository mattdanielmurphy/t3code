import { clerkFrontendApiUrlFromPublishableKey } from "@t3tools/shared/relayAuth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Signature from "effect/crypto/Signature";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";

import { CLOUD_LINKED_USER_ID } from "../cloud/config.ts";
import { clerkPublishableKey } from "../cloud/publicConfig.ts";
import * as ServerSecretStore from "./ServerSecretStore.ts";

export class SlubAccountSignInError extends Schema.TaggedError<SlubAccountSignInError>()(
  "SlubAccountSignInError",
  { reason: Schema.Literals(["unavailable", "invalid_token", "not_owner"]) },
) {}

const COMPACT_JWT = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/;

/** Pairing tokens are short one-time codes; a Slub account session token is a compact JWT. */
export const isSlubAccountToken = (credential: string) => COMPACT_JWT.test(credential);

const SessionClaims = Schema.Struct({ sub: Schema.String });

/**
 * Verifies a Slub account (Clerk) session token and that its account owns this environment.
 * Pure over its inputs so tests can pass a local key set.
 */
export const verifySlubAccountOwner = Effect.fn("SlubAccountSignIn.verify")(function* (input: {
  readonly token: string;
  readonly issuer: string;
  readonly ownerUserId: Option.Option<string>;
}) {
  const owner = Option.filter(input.ownerUserId, (id) => id.length > 0);
  if (Option.isNone(owner)) {
    return yield* new SlubAccountSignInError({ reason: "unavailable" });
  }
  const verified = yield* Jwt.verifyWithKeySet(SessionClaims, input.token, {
    algorithms: ["RS256"],
    issuer: input.issuer,
    clockTolerance: "60 seconds",
    requiredClaims: ["exp", "sub"],
  }).pipe(Effect.mapError(() => new SlubAccountSignInError({ reason: "invalid_token" })));
  if (verified.claims.sub !== owner.value) {
    return yield* new SlubAccountSignInError({ reason: "not_owner" });
  }
});

export class SlubAccountSignIn extends Context.Service<
  SlubAccountSignIn,
  {
    /** Succeeds only for a valid session token of the account that owns this environment. */
    readonly verifyOwner: (token: string) => Effect.Effect<void, SlubAccountSignInError>;
  }
>()("t3/auth/SlubAccountSignIn") {}

const bytesToString = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export const layer = Layer.effect(
  SlubAccountSignIn,
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const httpClient = yield* HttpClient.HttpClient;
    const signature = yield* Signature.Signature;
    const issuer = Option.liftThrowable(() =>
      clerkFrontendApiUrlFromPublishableKey(clerkPublishableKey()),
    )();
    const jwks = Option.isSome(issuer)
      ? yield* Jwks.makeRemote({ url: `${issuer.value}/.well-known/jwks.json` }).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.option,
        )
      : Option.none();
    return SlubAccountSignIn.of({
      verifyOwner: Effect.fn("SlubAccountSignIn.verifyOwner")(function* (token: string) {
        if (Option.isNone(issuer) || Option.isNone(jwks)) {
          return yield* new SlubAccountSignInError({ reason: "unavailable" });
        }
        const stored = yield* secrets
          .get(CLOUD_LINKED_USER_ID)
          .pipe(Effect.mapError(() => new SlubAccountSignInError({ reason: "unavailable" })));
        yield* verifySlubAccountOwner({
          token,
          issuer: issuer.value,
          ownerUserId: Option.map(stored, bytesToString),
        }).pipe(
          Effect.provideService(Jwks.Jwks, jwks.value),
          Effect.provideService(Signature.Signature, signature),
        );
      }),
    });
  }),
).pipe(
  Layer.provide(
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })),
    ),
  ),
);

export const layerDisabled = Layer.succeed(
  SlubAccountSignIn,
  SlubAccountSignIn.of({
    verifyOwner: Effect.fn("SlubAccountSignIn.verifyOwnerDisabled")(function* () {
      return yield* new SlubAccountSignInError({ reason: "unavailable" });
    }),
  }),
);
