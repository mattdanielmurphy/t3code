import { describe, expect, it } from "vite-plus/test";
import { EXPIRED_CODE_MESSAGE, signInTicket, ticketErrorMessage } from "../mobile/signIn";

describe("Slub account sign-in codes", () => {
  it("accepts only the sign-in ticket URL", () => {
    expect(signInTicket("slubcode://sign-in?ticket=abc%2Bdef")).toBe("abc+def");
    for (const input of [
      "",
      "https://example.com",
      "t3code://sign-in?ticket=abc",
      "slubcode://pair?ticket=abc",
      "slubcode://sign-in/?ticket=abc",
      "slubcode://sign-in?ticket=",
      "slubcode://sign-in?ticket=%20",
      "slubcode://sign-in?ticket=abc&ticket=def",
      "slubcode://sign-in?ticket=abc&extra=1",
      "slubcode://sign-in?ticket=abc#fragment",
      "slubcode://user@sign-in?ticket=abc",
    ])
      expect(signInTicket(input)).toBeNull();
  });

  it("explains expired and consumed tickets without exposing the server error", () => {
    for (const code of [
      "sign_in_token_expired",
      "sign_in_token_invalid",
      "ticket_already_used",
      "form_code_incorrect",
    ]) {
      const message = ticketErrorMessage({
        errors: [{ code, longMessage: "private server detail" }],
      });
      if (code !== "form_code_incorrect") expect(message).toBe(EXPIRED_CODE_MESSAGE);
      expect(message).not.toContain("private server detail");
    }
    expect(ticketErrorMessage(new Error("offline"))).toContain("Check your connection");
  });
});
