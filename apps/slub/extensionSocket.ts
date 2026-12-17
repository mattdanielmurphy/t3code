import { AuthWebSocketTicketResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import {
  ConnectionBlockedError,
  ConnectionTransientError,
} from "../../packages/client-runtime/src/connection/model";

const unavailable = () =>
  new ConnectionTransientError({
    reason: "network",
    detail: "Could not authorize the sidebar workspace connection.",
  });

// Chrome sends the framed app's SameSite=Lax cookie on fetch, but not on a
// WebSocket handshake. Keep the ticket inside the app, even on reconnect.
export const authorizeExtensionSocket = Effect.fn("slub.authorizeExtensionSocket")(function* (
  socketUrl: string,
) {
  if (
    typeof window === "undefined" ||
    window.parent === window ||
    !window.location.ancestorOrigins?.[0]?.startsWith("chrome-extension://")
  ) {
    return socketUrl;
  }

  const url = new URL(socketUrl);
  const expected = new URL("/ws", window.location.origin);
  expected.protocol = expected.protocol === "https:" ? "wss:" : "ws:";
  if (
    url.origin !== expected.origin ||
    url.pathname !== expected.pathname ||
    url.username ||
    url.password ||
    url.hash
  ) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      detail: "The sidebar workspace connection must use the app's own server.",
    });
  }

  const endpoint = new URL("/api/auth/websocket-ticket/rpc", window.location.origin);
  const response = yield* HttpClient.post(endpoint).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, {
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    }),
    Effect.timeout("10 seconds"),
    Effect.mapError(unavailable),
  );
  if (response.status === 401 || response.status === 403) {
    return yield* new ConnectionBlockedError({
      reason: response.status === 401 ? "authentication" : "permission",
      hop: "server",
      detail: "The server refused the sidebar session.",
    });
  }
  if (response.status !== 200) return yield* unavailable();
  const issued = yield* HttpClientResponse.schemaBodyJson(AuthWebSocketTicketResult)(response).pipe(
    Effect.timeout("10 seconds"),
    Effect.mapError(unavailable),
  );
  url.searchParams.set("wsTicket", Redacted.value(issued.ticket));
  return url.href;
});
