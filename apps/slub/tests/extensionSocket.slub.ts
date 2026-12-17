import { FetchHttpClient } from "effect/http";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { authorizeExtensionSocket } from "../extensionSocket";

const endpoint = "ws://localhost:3773/ws?clientSurface=web";
const request = vi.fn<typeof fetch>();
const attemptFor = (url: string) =>
  authorizeExtensionSocket(url).pipe(Effect.provideService(FetchHttpClient.Fetch, request));
const authorize = (url = endpoint) => Effect.runPromise(attemptFor(url));

function sidebar(origin = "http://localhost:3773", parent = "chrome-extension://example") {
  vi.stubGlobal("window", { parent: {}, location: { origin, ancestorOrigins: [parent] } });
  return request.mockReset();
}
afterEach(() => vi.unstubAllGlobals());

it("keeps ordinary browser, desktop and non-extension connections unchanged", async () => {
  const request = sidebar(undefined, "https://parent.invalid");
  expect(await authorize()).toBe(endpoint);
  vi.stubGlobal("window", { location: { ancestorOrigins: [] } });
  expect(await authorize()).toBe(endpoint);
  vi.stubGlobal("window", undefined);
  expect(await authorize()).toBe(endpoint);
  expect(request).not.toHaveBeenCalled();
});

it("uses a fresh RPC ticket for every attempt without losing existing parameters", async () => {
  const request = sidebar()
    .mockResolvedValueOnce(
      Response.json({ expiresAt: "2030-01-01T00:00:00.000Z", ticket: "first" }),
    )
    .mockResolvedValueOnce(
      Response.json({ expiresAt: "2030-01-01T00:00:00.000Z", ticket: "next+attempt" }),
    );
  const attempt = attemptFor(endpoint);
  expect(await Effect.runPromise(attempt)).toBe(endpoint + "&wsTicket=first");
  expect(await Effect.runPromise(attempt)).toBe(endpoint + "&wsTicket=next%2Battempt");
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenCalledWith(
    new URL("http://localhost:3773/api/auth/websocket-ticket/rpc"),
    expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    }),
  );
});

it("accepts a matching secure workspace but refuses other destinations before minting", async () => {
  const request = sidebar("https://example.test");
  for (const url of [
    "ws://example.test/ws",
    "wss://example.test:8080/ws",
    "wss://example.test/other",
    "wss://example.test.invalid/ws",
    "wss://user@example.test/ws",
  ]) {
    await expect(authorize(url)).rejects.toMatchObject({ reason: "configuration" });
  }
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(
    Response.json({ expiresAt: "2030-01-01T00:00:00.000Z", ticket: "secure" }),
  );
  expect(await authorize("wss://example.test/ws")).toBe("wss://example.test/ws?wsTicket=secure");
});

it("keeps refusals distinct from retryable failures and discards response details", async () => {
  sidebar()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ expiresAt: "2030-01-01T00:00:00.000Z", ticket: "" }))
    .mockRejectedValueOnce(new Error("private upstream detail"));
  for (const reason of ["authentication", "permission", "network", "network"]) {
    await expect(authorize()).rejects.toMatchObject({
      reason,
      detail: expect.not.stringContaining("private"),
    });
  }
});
