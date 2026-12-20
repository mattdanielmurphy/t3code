import { expect, it } from "vite-plus/test";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { correctPreview, prepareDictation } from "../dictationContextContract";
import { auditedSource } from "../scripts/stageUpstream";

function message(text: string, type = "assistant_message", sourceThreadId = "here", extra = {}) {
  return {
    visibility: "local",
    sourceThreadId,
    item: { type, text, createdBy: "user", ...extra },
  } as unknown as OrchestrationV2ProjectedTurnItem;
}
const threadId = "here";
const choice = message(
  "Choose **Rinse & Spin** if the Maytag has it. If your only choices are Quick Wash and Normal/Regular, use Quick Wash.",
);
const heard = "It's got drain and spin, but not Rensen's been.";
const intended = "It's got Drain & Spin, but not Rinse & Spin.";

it("uses the current reply, keeps the other choice and leaves the negation intact", () => {
  const correct = prepareDictation({ threadId, rows: [choice] });
  expect(correct(heard)).toBe(intended);
  expect(
    correctPreview(
      { committed: "It's got drain and spin,", tentative: "but not Rensen's been." },
      correct,
    ),
  ).toEqual({ committed: "It's got Drain & Spin,", tentative: " but not Rinse & Spin." });
  expect(correct("the maytag")).toBe("the Maytag");
  expect(correct("It’s got drain and spin, but not Rensen’s been.")).toBe(
    intended.replace("It's", "It’s"),
  );
  expect(correct("Not rinse and spin, use quick wash.")).toBe("Not Rinse & Spin, use Quick Wash.");
  expect(correct("Not drain and spin, but not Rensen’s been.")).toBe(
    "Not Drain & Spin, but not Rinse & Spin.",
  );
  expect(correct("Keep wash and spin, instead of Rensen’s been.")).toBe(
    "Keep Wash & Spin, instead of Rinse & Spin.",
  );
});

it("uses the selected text and supports an unrelated pair without any example dictionary", () => {
  const correct = prepareDictation({ threadId, rows: [], focus: ["Select **Rock & Soul**."] });
  expect(correct("music and soul, but not Rocken's sole.")).toBe(
    "Music & Soul, but not Rock & Soul.",
  );
  expect(correct(heard)).toBe(heard);
});

it("keeps real names, corrections, quotes, code, ambiguity and an unsupported fragment", () => {
  const correct = prepareDictation({
    threadId,
    rows: [choice, message("Nearby in Fort Saskatchewan.")],
  });
  for (const text of [
    "Rensen's been here before.",
    "It's got drain and spin, but not Rensen’s been around.",
    "Port Chats",
    "Fort Nelson",
    "Port Saskatchewan, not Fort Saskatchewan.",
    "I meant Port Saskatchewan.",
    "It is named Port Saskatchewan.",
    "Say “Port Saskatchewan” and `Port Saskatchewan`.",
    "The new name is Forth Saskatchewan.",
    "Don’t change /quick wash or quick wash.example.",
    "No detergent. Never.",
  ])
    expect(correct(text)).toBe(text);
  expect(correct("Look near Port Saskatchewan.")).toBe("Look near Fort Saskatchewan.");
});

it("limits evidence to the current thread, fresh session and human input", () => {
  for (const row of [
    message("Fort Saskatchewan", "assistant_message", "elsewhere"),
    message("Fort Saskatchewan", "reasoning"),
    message("Fort Saskatchewan", "user_message", threadId, { createdBy: "agent" }),
    message("Fort Saskatchewan", "user_message", threadId, { senderThreadId: "peer" }),
    message("API key: Fort Saskatchewan"),
    message("https://example.test/Fort Saskatchewan"),
    message("Password = Fort Saskatchewan"),
    message("```\nFort Saskatchewan\n```"),
    { ...message("Fort Saskatchewan"), visibility: "inherited" as const },
  ])
    expect(prepareDictation({ threadId, rows: [row] })("Port Saskatchewan")).toBe(
      "Port Saskatchewan",
    );
  expect(
    prepareDictation({
      threadId,
      rows: [choice, message("Start over", "user_message", threadId, { freshContext: true })],
    })(heard),
  ).toBe(heard);
  const second = prepareDictation({ threadId: "second", rows: [choice] });
  expect(second(heard)).toBe(heard);
});

it("reads local project and user spellings and keeps profiles separate", () => {
  const first = prepareDictation({
    threadId,
    rows: [message("Try LakeTown", "user_message")],
    project: "WindRiver",
    vocabulary: [{ term: "OpenShelf", aliases: ["open shelve"] }],
  });
  const phrase = "wind river, open shelve and lake town";
  expect(first(phrase)).toBe("WindRiver, OpenShelf and LakeTown");
  expect(prepareDictation({ threadId, rows: [] })(phrase)).toBe(phrase);
  expect(prepareDictation({ threadId, rows: [] })("Port Saskatchewan")).toBe("Port Saskatchewan");
});

it("keeps the compiled phone and web recording paths wired to the shared controller", () => {
  const mobile = (path: string) => auditedSource("apps/mobile/src/features/" + path);
  expect(
    mobile("threads/ThreadDetailScreen.tsx").match(/readDictation=\{readDictation\}/g),
  ).toHaveLength(2);
  expect(mobile("threads/ThreadDetailScreen.tsx")).toContain("readDictation([reaction.paragraph])");
  expect(mobile("threads/ThreadComposer.tsx")).toContain("props.readDictation");
  expect(mobile("threads/ThreadQuestionsCard.tsx")).toContain("props.readDictation");
  expect(mobile("voice-input/useVoiceInputController.ts")).toContain(
    "captured.prepareDictation?.()",
  );
  expect(mobile("voice-input/voiceInputSession.ts")).toContain("correctDictation?.(raw)");
  expect(auditedSource("apps/web/src/components/chat/ChatComposer.tsx")).toContain(
    "reaction.paragraph",
  );
  expect(auditedSource("apps/web/src/components/chat/ComposerQuestions.tsx")).toContain(
    "dictationFocus=",
  );
  expect(auditedSource("apps/web/src/speech/useEnvironmentSpeechInput.ts")).toContain(
    "readThreadDictation(dictationThread",
  );
});
