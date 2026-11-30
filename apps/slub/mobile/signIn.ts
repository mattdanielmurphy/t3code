export const INVALID_CODE_MESSAGE = "Scan the sign-in code shown in Slub Code on your Mac.";
export const EXPIRED_CODE_MESSAGE = "That code expired. Show a new one on your Mac.";

export function signInTicket(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      !value.startsWith("slubcode://sign-in?") ||
      url.protocol !== "slubcode:" ||
      url.hostname !== "sign-in" ||
      url.pathname !== "" ||
      url.hash !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== "" ||
      [...url.searchParams.keys()].length !== 1
    )
      return null;
    const ticket = url.searchParams.get("ticket");
    return ticket?.trim() ? ticket : null;
  } catch {
    return null;
  }
}

export function ticketErrorMessage(error: unknown): string {
  const errors =
    typeof error === "object" && error !== null && "errors" in error ? error.errors : null;
  const codes = Array.isArray(errors)
    ? errors.flatMap((entry: unknown) =>
        typeof entry === "object" &&
        entry !== null &&
        "code" in entry &&
        typeof entry.code === "string"
          ? [entry.code]
          : [],
      )
    : [];
  if (
    codes.some((code) => /ticket|token|expired|verification_failed|invalid_strategy/.test(code))
  ) {
    return EXPIRED_CODE_MESSAGE;
  }
  return "Could not sign in. Check your connection and scan the code again.";
}
