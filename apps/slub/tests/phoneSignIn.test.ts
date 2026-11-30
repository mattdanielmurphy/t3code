import { expect, it, vi } from "vite-plus/test";
import { createPhoneSignInToken, phoneSignInSecondsLeft, phoneSignInUrl } from "../phoneSignIn";
import { shouldOfferSlubAccount } from "../firstRun";
import { auditedSource } from "../scripts/stageUpstream";

it("mints a two-minute ticket for the authenticated user", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1900000000000);
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ token: "ticket+/=", expires_at: 1900000120000 }));
  const result = await createPhoneSignInToken("user_test", "test-secret", transport);
  expect(transport).toHaveBeenCalledWith(
    "https://api.clerk.com/v1/sign_in_tokens",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ user_id: "user_test", expires_in_seconds: 120 }),
      headers: { Authorization: "Bearer test-secret", "Content-Type": "application/json" },
    }),
  );
  expect(result).toEqual({ token: "ticket+/=", expiresAt: new Date(1900000120000).toISOString() });
  expect(new URL(phoneSignInUrl(result.token)).searchParams.get("ticket")).toBe(result.token);
  expect(phoneSignInUrl("ticket")).toBe("slubcode://sign-in?ticket=ticket");
  expect(phoneSignInSecondsLeft(result.expiresAt, 1900000000000)).toBe(120);
  expect(phoneSignInSecondsLeft(result.expiresAt, 1900000120001)).toBe(0);
  now.mockRestore();
});

it("does not expose Clerk errors or accept malformed tickets", async () => {
  for (const response of [
    new Response("private provider error", { status: 500 }),
    Response.json({}),
    Response.json({ token: "", expires_at: 1 }),
  ]) {
    await expect(
      createPhoneSignInToken(
        "user_test",
        "test-secret",
        vi.fn<typeof fetch>().mockResolvedValue(response),
      ),
    ).rejects.toThrow("Phone sign-in is unavailable");
  }
});

it("offers a skippable sign-in step only until dismissed or signed in", () => {
  expect(shouldOfferSlubAccount({ getItem: () => null }, false)).toBe(true);
  expect(shouldOfferSlubAccount({ getItem: () => "done" }, false)).toBe(false);
  expect(shouldOfferSlubAccount({ getItem: () => null }, true)).toBe(false);
});

it("audits the contract and handler edits and preserves dropped mobile telemetry", () => {
  expect(auditedSource("packages/contracts/src/relay.ts")).toContain(
    'HttpApiEndpoint.post("slubPhoneSignIn", "/v1/slub/phone-sign-in"',
  );
  const api = auditedSource("infra/relay/src/http/Api.ts");
  expect(api).toContain('"slubPhoneSignIn"');
  expect(api).toContain("createPhoneSignInToken(userId, Redacted.value(config.clerkSecretKey))");
  expect(auditedSource("infra/relay/src/worker.ts")).toContain('"mobileTelemetry"');
});
