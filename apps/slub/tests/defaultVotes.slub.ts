import { expect, it } from "vite-plus/test";
import { createVoteClient, type VoteStorage } from "../defaultVotes";
import { settingValueIsVoteSafe, voteValueFor } from "../voteSafety";

function memoryStorage(): VoteStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

function harness(online = true) {
  const requests: Array<{ method: string; body: Record<string, unknown> }> = [];
  const scheduled: Array<() => void> = [];
  let up = online;
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    if (!up) throw new TypeError("offline");
    requests.push({ method: String(init.method), body: JSON.parse(String(init.body)) });
    return { ok: true } as Response;
  }) as unknown as typeof fetch;
  const storage = memoryStorage();
  const client = createVoteClient({
    storage,
    fetch: fakeFetch,
    appVersion: "1.2.3",
    randomId: () => "install-1",
    schedule: (work) => void scheduled.push(work),
  });
  return { client, requests, scheduled, storage, setUp: (value: boolean) => void (up = value) };
}

it("sends only the key, a safe value, the app version and the install id", async () => {
  const { client, requests } = harness();
  await client.castVote("confirmQuit", "always");
  await client.castVote("fontFamilyCode", "My Secret Font");
  expect(requests[0]).toEqual({
    method: "POST",
    body: {
      kind: "default-vote",
      key: "confirmQuit",
      value: "always",
      appVersion: "1.2.3",
      installId: "install-1",
    },
  });
  expect(requests[1]!.body).toEqual({
    kind: "default-vote",
    key: "fontFamilyCode",
    appVersion: "1.2.3",
    installId: "install-1",
  });
});

it("never sends a value for free text, credentials or records", () => {
  for (const key of [
    "fontFamilyCode",
    "branchNamePrefix",
    "threadTitleInstructions",
    "cloudSpeechCredentials",
    "providerInstances",
    "projectScriptOverrides",
    "usageModelAliases",
    "browserCustomSearchUrl",
    "notASetting",
  ]) {
    expect(settingValueIsVoteSafe(key), key).toBe(false);
    expect(voteValueFor(key, "typed text"), key).toEqual({});
  }
  for (const key of ["wordWrap", "appearanceContrast", "diffLayout", "snoozePresets"]) {
    expect(settingValueIsVoteSafe(key), key).toBe(true);
  }
  expect(voteValueFor("snoozePresets", [{ kind: "at", day: "today", time: "18:00" }])).toEqual({
    value: [{ kind: "at", day: "today", time: "18:00" }],
  });
});

it("says thanks at once and queues the vote while the backend is unreachable", async () => {
  const { client, requests, scheduled, setUp } = harness(false);
  await client.castVote("wordWrap", false);
  expect(client.hasVoted("wordWrap")).toBe(true);
  expect(requests).toHaveLength(0);
  expect(scheduled).toHaveLength(1);
  setUp(true);
  scheduled[0]!();
  await client.flush();
  expect(requests.map((request) => request.method)).toEqual(["POST"]);
  expect(client.hasVoted("wordWrap")).toBe(true);
});

it("withdraws a vote, and drops one the server never saw without calling it", async () => {
  const { client, requests, setUp } = harness();
  await client.castVote("wordWrap", false);
  await client.withdrawVote("wordWrap");
  expect(client.hasVoted("wordWrap")).toBe(false);
  expect(requests.map((request) => request.method)).toEqual(["POST", "DELETE"]);

  setUp(false);
  await client.castVote("diffLayout", "split");
  await client.withdrawVote("diffLayout");
  setUp(true);
  await client.flush();
  expect(requests.map((request) => request.method)).toEqual(["POST", "DELETE"]);
});

it("keeps one install id and its votes across restarts", async () => {
  const { client, storage } = harness(false);
  await client.castVote("wordWrap", false);
  const again = createVoteClient({
    storage,
    fetch: (async () => ({ ok: true })) as unknown as typeof fetch,
    appVersion: "1.2.3",
    randomId: () => "other",
    schedule: () => undefined,
  });
  expect(again.installId()).toBe("install-1");
  expect(again.hasVoted("wordWrap")).toBe(true);
});
