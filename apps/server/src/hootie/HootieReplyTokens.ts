import * as Context from "effect/Context";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as PayloadSigner from "../auth/PayloadSigner.ts";

const SIGNING_SECRET_NAME = "hootie-reply-signing-key";

const payload = (threadId: string, askId: string) => `hootie-reply:${threadId}:${askId}`;

/**
 * The reply token a `thread.hootie_addressed` event carries. Only the chat the event reached
 * sees it, so an answer that presents it comes from that chat, not from another chat sharing
 * the same outside sign-in. Derived from the ask, so nothing secret is stored; the ask's single
 * answer and its time limit make it single use.
 */
export class HootieReplyTokens extends Context.Service<
  HootieReplyTokens,
  {
    readonly sign: (threadId: string, askId: string) => Effect.Effect<string>;
    readonly verify: (threadId: string, askId: string, token: string) => Effect.Effect<boolean>;
  }
>()("t3/hootie/HootieReplyTokens") {}

const fromSigner = <E>(signer: PayloadSigner.PayloadSigner<E>) =>
  HootieReplyTokens.of({
    sign: Effect.fn("HootieReplyTokens.sign")(function* (threadId: string, askId: string) {
      return yield* signer.sign(payload(threadId, askId)).pipe(Effect.orDie);
    }),
    verify: Effect.fn("HootieReplyTokens.verify")(function* (
      threadId: string,
      askId: string,
      token: string,
    ) {
      if (token.length === 0 || token.length > 200) return false;
      return yield* signer.verify(payload(threadId, askId), token).pipe(Effect.orDie);
    }),
  });

export const layer = Layer.effect(
  HootieReplyTokens,
  Effect.map(PayloadSigner.make(SIGNING_SECRET_NAME), fromSigner),
);

/** A fixed key, for tests. */
export const layerTest = Layer.effect(
  HootieReplyTokens,
  Effect.map(PayloadSigner.fromSecret(new Uint8Array(32).fill(7)), fromSigner),
).pipe(Layer.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))));
