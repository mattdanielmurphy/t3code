import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { SecretRequestAnswerInput, secretRequestPageUrl } from "./secretRequest.ts";

describe("secretRequestPageUrl", () => {
  it("opens only http and https pages", () => {
    expect(secretRequestPageUrl("https://accounts.google.com/o/oauth2/auth?x=1")?.host).toBe(
      "accounts.google.com",
    );
    expect(secretRequestPageUrl("javascript:alert(1)")).toBeNull();
    expect(secretRequestPageUrl("https://?state=x")).toBeNull();
    expect(secretRequestPageUrl("not a url")).toBeNull();
  });
});

describe("SecretRequestAnswerInput", () => {
  const ids = { threadId: "thread", turnItemId: "item" };
  const decode = Schema.decodeUnknownSync(SecretRequestAnswerInput);
  const encode = Schema.encodeSync(SecretRequestAnswerInput);

  it("keeps a secret's leading and trailing spaces through decode and encode", () => {
    const single = decode({ ...ids, answer: { type: "save", secret: " hunter2 " } });
    expect(single.answer).toEqual({ type: "save", secret: " hunter2 " });
    expect(encode(single).answer).toEqual({ type: "save", secret: " hunter2 " });
    const fields = decode({ ...ids, answer: { type: "save", values: { password: "pw " } } });
    expect(fields.answer).toEqual({ type: "save", values: { password: "pw " } });
  });

  it("still rejects a blank secret", () => {
    expect(() => decode({ ...ids, answer: { type: "save", secret: "   " } })).toThrow();
    expect(() => decode({ ...ids, answer: { type: "save", values: { a: " " } } })).toThrow();
  });
});
