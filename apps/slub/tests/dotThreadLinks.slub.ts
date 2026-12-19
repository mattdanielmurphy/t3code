// @effect-diagnostics nodeBuiltinImport:off -- The test reads the live link page's source.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import {
  formatHostedThreadLink,
  hasThreadLinks,
  hostedThreadLink,
  parseThreadLinkHref,
  threadLinkRefs,
} from "@t3tools/shared/threadLinks";
import { expect, it } from "vite-plus/test";

import { threadLinkFor } from "../../server/src/mcp/McpInvocationContext.ts";
import { isSlubLink, parseSlubLink } from "../asanaLinks.ts";
import { applyEdits } from "../scripts/overlay.ts";

// A real thread on this Mac: "Fix iOS Thread Reply Questions".
const realRef = {
  environmentId: EnvironmentId.make("d682971c-b70f-4199-b034-62aa67ffab4f"),
  threadId: ThreadId.make("a4d2167a-80e5-48bf-9892-e3dd8d4e34f7"),
};
// MCP-launched thread ids hold a colon, which the link escapes.
const mcpRef = {
  environmentId: EnvironmentId.make("f0a64d4e-a5d9-457e-a1e6-b486e81a5deb"),
  threadId: ThreadId.make("mcp:00f7e9ba-04f6-4a0c-a4cb-9fee82afbf81"),
};

/** The live open.slub.cc page's own `schemeFor`, run as the browser would. */
function linkPageTarget(link: string): string | null {
  const html = NodeFS.readFileSync(NodePath.resolve(__dirname, "../open-slub/index.html"), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  const sandbox: { schemeFor?: (pathname: string, search: string) => string | null } = {};
  NodeVM.runInNewContext(`${script}\nthis.schemeFor = schemeFor;`, sandbox);
  const url = new URL(link);
  return sandbox.schemeFor!(url.pathname, url.search);
}

/** What the shipped desktop shell does with a `slubcode:` link before routing it. */
const desktopRoute = (schemeLink: string) =>
  parseSlubLink(schemeLink.replace(/^slubcode:/i, "t3code:"));

it.each([realRef, mcpRef])("connector, copy and Dot links open the same thread", (ref) => {
  const connector = threadLinkFor(
    { environmentId: ref.environmentId, client: { hostedAppUrl: "https://app.t3.codes" } } as never,
    ref.threadId,
  );
  expect(connector.startsWith("https://open.slub.cc/t/")).toBe(true);
  expect(connector).not.toContain("t3");
  expect(threadChipCopyTarget(ref, "Fix").value).toBe(connector);
  expect(formatHostedThreadLink(ref, "Fix", "https://app.t3.codes")).toBe(`[Fix](${connector})`);
  expect(hostedThreadLink(ref)).toBe(connector);

  // In Dot, the desktop shell takes the link itself instead of opening a popup window.
  const expected = { kind: "thread", environmentId: ref.environmentId, threadId: ref.threadId };
  expect(isSlubLink(connector)).toBe(true);
  expect(parseSlubLink(connector)).toEqual(expected);

  // Anywhere else, the link page hands the same ids to the app.
  const schemeLink = linkPageTarget(connector)!;
  expect(schemeLink.startsWith("slubcode://t/")).toBe(true);
  expect(desktopRoute(schemeLink)).toEqual(expected);
  expect(desktopRoute(schemeLink.replace("://t/", "://threads/"))).toEqual(expected);

  // Inside Slub the link still renders as a thread chip.
  expect(hasThreadLinks(`[Fix](${connector})`)).toBe(true);
  expect(parseThreadLinkHref(connector)).toEqual(ref);
  expect(threadLinkRefs(`[Fix](${connector})`, ref.environmentId)).toContainEqual(ref);
});

it("older app.t3.codes and code.slub.cc links open in place too", () => {
  const path =
    "/threads/f0a64d4e-a5d9-457e-a1e6-b486e81a5deb/mcp%3A00f7e9ba-04f6-4a0c-a4cb-9fee82afbf81";
  for (const origin of ["https://app.t3.codes", "https://code.slub.cc"]) {
    expect(parseSlubLink(`${origin}${path}`)).toEqual({
      kind: "thread",
      environmentId: mcpRef.environmentId,
      threadId: mcpRef.threadId,
    });
  }
  expect(parseThreadLinkHref(`https://app.t3.codes${path}`)).toEqual(mcpRef);
});

it("ignores lookalike hosts and other paths", () => {
  const path = "/threads/env-1/thread-1";
  expect(isSlubLink(`https://app.t3.codes.example.test${path}`)).toBe(false);
  expect(isSlubLink(`http://app.t3.codes${path}`)).toBe(false);
  expect(isSlubLink(`https://app.t3.codes${path}/extra`)).toBe(false);
  expect(isSlubLink("https://app.t3.codes/settings")).toBe(false);
  expect(isSlubLink("https://open.slub.cc.example.test/t/env-1/thread-1")).toBe(false);
  expect(isSlubLink("https://open.slub.cc/threads/env-1/thread-1")).toBe(false);
  expect(isSlubLink("slubcode://threads/env-1/thread-1/git/push")).toBe(false);
  expect(isSlubLink("slubcode://threads/env-1/%E0%A4%A")).toBe(false);
  expect(parseThreadLinkHref("https://open.slub.cc/t/env-1/thread-1?prompt=go")).toBeNull();
});

it("applies an override's replacement text literally", () => {
  const entry = {
    upstream: "x.ts",
    blob: "",
    reason: "test",
    edits: [{ before: "A", after: "`\\$&` $' $$" }],
  };
  expect(applyEdits("[A]", entry)).toBe("[`\\$&` $' $$]");
});
