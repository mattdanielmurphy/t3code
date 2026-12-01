import { expect, it } from "vite-plus/test";
import {
  PROJECT_GUESS_TIMING,
  createGuessController,
  effectiveChoice,
  type GuessDraft,
  type GuessProject,
  type GuessResult,
  type GuessState,
} from "../projectGuessController.ts";
import { guessImageSize } from "../projectGuessImages.ts";

const draft = (text: string, attachments = "", hasImages = false): GuessDraft => ({
  text,
  attachments,
  hasImages,
});
const result = (projectId: string | null): GuessResult => ({
  projectId,
  confidence: 0.9,
  reason: "",
});
const env = "env-1";
const project = (projectId: string): GuessProject => ({ environmentId: env, projectId });

function setup() {
  let now = 0;
  const pending: Array<{ at: number; run: () => void; handle: number }> = [];
  let nextHandle = 1;
  const timers = {
    set: (run: () => void, ms: number) => {
      const handle = nextHandle++;
      pending.push({ at: now + ms, run, handle });
      return handle;
    },
    clear: (handle: unknown) => {
      const index = pending.findIndex((entry) => entry.handle === handle);
      if (index !== -1) pending.splice(index, 1);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const entry of pending.filter((candidate) => candidate.at <= now)) {
      pending.splice(pending.indexOf(entry), 1);
      entry.run();
    }
  };
  const asked: Array<{
    text: string;
    origin: GuessProject | null;
    resolve: (r: GuessResult | null) => void;
  }> = [];
  const states: GuessState[] = [];
  const controller = createGuessController({
    timers,
    ask: ({ draft: asking, origin }) =>
      new Promise((resolve) => asked.push({ text: asking.text, origin, resolve })),
    onChange: (state) => states.push(state),
  });
  return { controller, asked, advance, states };
}

const flush = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

it("waits for typing to pause, then asks once with the final text", () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("h"));
  advance(300);
  controller.update(draft("he"));
  advance(300);
  controller.update(draft("hel"));
  advance(PROJECT_GUESS_TIMING.debounceMs - 1);
  expect(asked).toHaveLength(0);
  advance(1);
  expect(asked.map((call) => call.text)).toEqual(["hel"]);
});

it("makes no call for an empty or whitespace draft", () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("   "));
  advance(5000);
  expect(asked).toHaveLength(0);
});

it("asks at once for a paste and for an attachment", () => {
  const { controller, asked } = setup();
  controller.update(draft("x".repeat(PROJECT_GUESS_TIMING.pasteChars)));
  expect(asked).toHaveLength(1);
  controller.update(draft("x".repeat(PROJECT_GUESS_TIMING.pasteChars), "shot.png", true));
  expect(asked).toHaveLength(2);
});

it("asks for a screenshot pasted into an otherwise empty draft", () => {
  const { controller, asked } = setup();
  controller.update(draft("", "shot.png", true));
  expect(asked).toHaveLength(1);
});

it("ignores a stale answer: only the newest request counts", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("first"));
  advance(700);
  controller.update(draft("first and more"));
  advance(700);
  expect(asked).toHaveLength(2);
  asked[1]!.resolve(result("new"));
  await flush();
  asked[0]!.resolve(result("old"));
  await flush();
  expect(controller.state().guess?.projectId).toBe("new");
});

it("ignores an answer that arrives while the user is typing again", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("first"));
  advance(700);
  controller.update(draft("first!"));
  asked[0]!.resolve(result("stale"));
  await flush();
  expect(controller.state().guess).toBeNull();
});

it("clears the guess when the draft empties and drops the answer on its way", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("hello"));
  advance(700);
  asked[0]!.resolve(result("garden"));
  await flush();
  expect(controller.state().guess?.projectId).toBe("garden");
  controller.update(draft("hello again"));
  advance(700);
  controller.update(draft(""));
  asked[1]!.resolve(result("late"));
  await flush();
  expect(controller.state().guess).toBeNull();
  expect(controller.state().pending).toBe(false);
});

it("shows pending only while a request is in flight", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("hello"));
  expect(controller.state().pending).toBe(false);
  advance(700);
  expect(controller.state().pending).toBe(true);
  asked[0]!.resolve(null);
  await flush();
  expect(controller.state().pending).toBe(false);
  expect(controller.state().guess).toBeNull();
});

it("a manual pick always wins: later guesses and answers on the way never change it", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("hello"));
  advance(700);
  controller.setManual({ kind: "project", project: project("music") });
  asked[0]!.resolve(result("garden"));
  await flush();
  expect(controller.state().guess).toBeNull();
  controller.update(draft("hello there, more words"));
  advance(5000);
  expect(asked).toHaveLength(1);
  expect(effectiveChoice(controller.state(), env)).toEqual({
    kind: "project",
    project: project("music"),
  });
});

it("a manual No project also beats a guess", () => {
  const { controller } = setup();
  controller.setManual({ kind: "none" });
  expect(effectiveChoice(controller.state(), env)).toEqual({ kind: "none" });
});

it("taking a pick back guesses again from the draft as it is", () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("hello"));
  advance(700);
  controller.setManual({ kind: "none" });
  controller.setManual(null);
  expect(asked).toHaveLength(2);
});

it("hands the origin to every request", () => {
  const { controller, asked, advance } = setup();
  controller.setOrigin(project("recipes"));
  controller.update(draft("hello"));
  advance(700);
  expect(asked[0]!.origin).toEqual(project("recipes"));
});

it("labels the guess, and falls back to no project without one", async () => {
  const { controller, asked, advance } = setup();
  expect(effectiveChoice(controller.state(), env)).toEqual({ kind: "none" });
  controller.update(draft("hello"));
  advance(700);
  asked[0]!.resolve(result("garden"));
  await flush();
  expect(effectiveChoice(controller.state(), env)).toEqual({
    kind: "project",
    project: project("garden"),
  });
});

it("a null project answer is no guess", async () => {
  const { controller, asked, advance } = setup();
  controller.update(draft("hello"));
  advance(700);
  asked[0]!.resolve(result(null));
  await flush();
  expect(controller.state().guess).toBeNull();
});

it("reset drops everything, including a manual pick", () => {
  const { controller } = setup();
  controller.setManual({ kind: "none" });
  controller.reset();
  expect(controller.state().manual).toBeNull();
});

it("shrinks images so the longest side is at most the limit", () => {
  expect(guessImageSize(4000, 2000, 1024)).toEqual({ width: 1024, height: 512 });
  expect(guessImageSize(500, 800, 1024)).toEqual({ width: 500, height: 800 });
  expect(guessImageSize(1000, 3000, 1024)).toEqual({ width: 341, height: 1024 });
});
