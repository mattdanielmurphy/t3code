import { expect, it, vi } from "vite-plus/test";
import {
  remainingSentence,
  sentenceEngine,
  sentencePrompt,
  sentenceRequests,
} from "../sentenceCompletion";
import { localSentence } from "../localSentence";

it("allows only a prose tail and rejects commands, paths, URLs and pasted identifiers", () => {
  for (const line of [
    "/send this to me",
    "look at https://fixture.invalid",
    "go to #project",
    "read this `code block",
    "match foo_bar() {}",
    "some name@fixture.invalid",
    "read the " + "a".repeat(48),
  ])
    expect(sentencePrompt(line)).toBeNull();
  expect(sentencePrompt("a different paragraph\nIs this what you want ")).toBe(
    "Is this what you want ",
  );
});

it("only offers a useful continuation after the characters already typed", () => {
  const prefix = "Can you make sure";
  const full = " this works before you send it?";
  expect(remainingSentence(prefix, full, prefix + " this wor")).toBe("ks before you send it?");
  for (const output of [
    "?",
    " test",
    " out",
    " https://fixture.invalid",
    " implausiblylongidentifierforthekeyboard text",
  ])
    expect(remainingSentence(prefix, output, prefix)).toBeNull();
  expect(remainingSentence(prefix, full, prefix + " that")).toBeNull();
});

it("discards an answer even when a different thread has identical text", async () => {
  const pending = Promise.withResolvers<string>();
  const show = vi.fn();
  const requests = sentenceRequests(
    vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(""),
    show,
  );
  requests.update("Please move the cursor ");
  requests.cancel();
  requests.update("Please move the cursor ");
  pending.resolve(" to the next line.");
  await pending.promise;
  expect(show).not.toHaveBeenCalled();
  requests.cancel();
});

it("does not start downloads or call a provider when no local engine is installed", async () => {
  const model = { availability: async () => "downloadable", create: vi.fn() };
  const engine = sentenceEngine(Object.assign(windowStub(), { LanguageModel: model }));
  expect(await engine?.("Can you close the")).toBe("");
  expect(model.create).not.toHaveBeenCalled();
  const worker = localSentence("no-such-app", "no-such-profile");
  expect(await worker.complete("Can you close the")).toBe("");
  worker.stop();
});

function windowStub() {
  return {} as Window;
}
