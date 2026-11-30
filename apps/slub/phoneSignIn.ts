// @effect-diagnostics globalDate:off -- Shared browser countdown and fetch transport; no Effect runtime.
export const PHONE_SIGN_IN_LIFETIME_SECONDS = 120;

export function phoneSignInUrl(token: string) {
  return `slubcode://sign-in?ticket=${encodeURIComponent(token)}`;
}

export function phoneSignInSecondsLeft(expiresAt: string, now = Date.now()) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
}

export async function createPhoneSignInToken(
  userId: string,
  secretKey: string,
  transport: typeof fetch = fetch,
) {
  const expiresAt = new Date(Date.now() + PHONE_SIGN_IN_LIFETIME_SECONDS * 1000).toISOString();
  const response = await transport("https://api.clerk.com/v1/sign_in_tokens", {
    method: "POST",
    headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId, expires_in_seconds: PHONE_SIGN_IN_LIFETIME_SECONDS }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Phone sign-in is unavailable");
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("token" in result) ||
    typeof result.token !== "string" ||
    !result.token
  )
    throw new Error("Phone sign-in is unavailable");
  return { token: result.token, expiresAt };
}
