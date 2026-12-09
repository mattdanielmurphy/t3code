import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { promptLinkAppPath, promptLinkDeepLink } from "@t3tools/shared/promptLinks";
import { hostedThreadLink, parseThreadLinkHref, threadLinkRefs } from "@t3tools/shared/threadLinks";
import { expect, it } from "vite-plus/test";

const ref = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread:delegated/mcp%3A1"),
};

it("uses the same first-party URL for copied links and the native handoff", () => {
  const path = "/threads/env-1/thread%3Adelegated%2Fmcp%253A1";
  const link = hostedThreadLink(ref);
  const candidates = [ref, { ...ref, threadId: ThreadId.make("thread:delegated/mcp:1") }];
  expect(link).toBe(`https://code.slub.cc${path}`);
  expect(threadChipCopyTarget(ref, "Fix").value).toBe(link);
  expect(parseThreadLinkHref(link)).toEqual(ref);
  expect(threadLinkRefs(`[Fix](${link})`, ref.environmentId)).toEqual(candidates);

  const route = "/env-1/thread%3Adelegated%2Fmcp%253A1";
  expect(promptLinkAppPath(link)).toBe(route);
  const deepLink = promptLinkDeepLink(route);
  expect(deepLink).toBe(`slubcode://threads${route}`);
  expect(promptLinkAppPath(deepLink)).toBe(route);
  expect(promptLinkAppPath(`t3code://threads${route}`)).toBe(route);

  const oldLink = `https://app.t3.codes${path}`;
  expect(parseThreadLinkHref(oldLink)).toEqual(ref);
  expect(promptLinkAppPath(oldLink)).toBe(route);
  expect(threadLinkRefs(oldLink, ref.environmentId)).toEqual(candidates);

  expect(promptLinkAppPath(`https://code.slub.cc.example.test${path}`)).toBeNull();
  expect(promptLinkAppPath(`https://user@code.slub.cc${path}`)).toBeNull();
  expect(parseThreadLinkHref(`${link}?prompt=go`)).toBeNull();
});
