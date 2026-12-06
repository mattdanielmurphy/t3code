import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Jwk from "effect/jose/Jwk";
import * as Jwks from "effect/jose/Jwks";
import * as Jwt from "effect/jose/Jwt";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { isSlubAccountToken, verifySlubAccountOwner } from "./SlubAccountSignIn.ts";

const ISSUER = "https://clerk.example.test";
const Claims = Schema.Struct({
  sub: Schema.String,
  iss: Schema.String,
  exp: Schema.Number,
  iat: Schema.Number,
});

const setup = Effect.gen(function* () {
  const pair = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "k1" });
  const privateKey = yield* Jwk.importPrivate(pair.privateKey, "RS256");
  const jwks = yield* Jwks.makeLocal({ keys: [pair.publicKey] });
  const now = 1_800_000_000;
  const sign = (claims: Partial<typeof Claims.Type> = {}, key = privateKey) =>
    Jwt.sign(Claims, { sub: "user_owner", iss: ISSUER, iat: now, exp: now + 60, ...claims }, key, {
      kid: "k1",
    }).pipe(Effect.map(Redacted.value));
  const verify = (token: string, ownerUserId: Option.Option<string>, issuer = ISSUER) =>
    verifySlubAccountOwner({ token, issuer, ownerUserId }).pipe(
      Effect.provideService(Jwks.Jwks, jwks),
      Effect.flip,
      Effect.map((error) => error.reason),
    );
  const accepts = (token: string, ownerUserId: Option.Option<string>) =>
    verifySlubAccountOwner({ token, issuer: ISSUER, ownerUserId }).pipe(
      Effect.provideService(Jwks.Jwks, jwks),
      Effect.as("ok" as const),
    );
  return { sign, verify, accepts, now };
}).pipe(Effect.provide(NodeCrypto.layer));

describe("verifySlubAccountOwner", () => {
  it.effect("accepts a signed token from the owner account", () =>
    Effect.gen(function* () {
      const { sign, accepts } = yield* setup;
      expect(yield* accepts(yield* sign(), Option.some("user_owner"))).toBe("ok");
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it.effect("never pairs a different account", () =>
    Effect.gen(function* () {
      const { sign, verify } = yield* setup;
      expect(yield* verify(yield* sign({ sub: "user_other" }), Option.some("user_owner"))).toBe(
        "not_owner",
      );
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it.effect("refuses when the environment has no linked owner", () =>
    Effect.gen(function* () {
      const { sign, verify } = yield* setup;
      const token = yield* sign();
      expect(yield* verify(token, Option.none())).toBe("unavailable");
      expect(yield* verify(token, Option.some(""))).toBe("unavailable");
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it.effect("rejects wrong issuer, expired and foreign-key tokens", () =>
    Effect.gen(function* () {
      const { sign, verify, now } = yield* setup;
      const owner = Option.some("user_owner");
      expect(yield* verify(yield* sign({ iss: "https://evil.test" }), owner)).toBe("invalid_token");
      const expiring = yield* sign({ exp: now + 60 });
      yield* TestClock.setTime((now + 200) * 1000);
      expect(yield* verify(expiring, owner)).toBe("invalid_token");
      yield* TestClock.setTime(0);
      const stranger = yield* Jwk.generateKeyPair({ algorithm: "RS256", kid: "k1" });
      const strangerKey = yield* Jwk.importPrivate(stranger.privateKey, "RS256");
      expect(yield* verify(yield* sign({}, strangerKey), owner)).toBe("invalid_token");
      expect(yield* verify("eyJhbGciOiJub25lIn0.e30.", owner)).toBe("invalid_token");
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );
});

describe("isSlubAccountToken", () => {
  it("tells session JWTs from one-time pairing tokens", () => {
    expect(isSlubAccountToken("eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln")).toBe(true);
    expect(isSlubAccountToken("A1B2C3D4E5F6")).toBe(false);
    expect(isSlubAccountToken("eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0")).toBe(false);
  });
});
