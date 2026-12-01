import { describe, expect, it } from "vite-plus/test";
import {
  createFirstSendLinks,
  mergeCardPrompt,
  type PendingCard,
  type ThreadKey,
} from "../asanaPending.ts";

const thread: ThreadKey = { environmentId: "env-1", threadId: "thread-1" };
const card: PendingCard = { projectId: "1200", taskGid: "5555" };

function harness(existsAlready = false) {
  const listeners = new Set<() => void>();
  const links: Array<{ ref: ThreadKey; card: PendingCard }> = [];
  const links$ = createFirstSendLinks({
    watchThread: (_ref, onExists) => {
      if (existsAlready) onExists();
      listeners.add(onExists);
      return () => {
        listeners.delete(onExists);
      };
    },
    link: (ref, linked) => {
      links.push({ ref, card: linked });
    },
  });
  const sendFirstMessage = () => {
    for (const listener of listeners) listener();
  };
  return { links$, links, listeners, sendFirstMessage };
}

describe("links made on the first send", () => {
  it("makes no link while the draft has no server thread", () => {
    const { links$, links } = harness();
    links$.register(thread, card);
    expect(links).toEqual([]);
    expect(links$.size()).toBe(1);
  });

  it("links once, to the card, when the thread first appears", () => {
    const { links$, links, sendFirstMessage, listeners } = harness();
    links$.register(thread, card);
    sendFirstMessage();
    sendFirstMessage();
    expect(links).toEqual([{ ref: thread, card }]);
    expect(links$.size()).toBe(0);
    expect(listeners.size).toBe(0);
  });

  it("leaves no link when the draft is abandoned", () => {
    const { links$, links, sendFirstMessage, listeners } = harness();
    links$.register(thread, card);
    links$.cancel(thread);
    sendFirstMessage();
    expect(links).toEqual([]);
    expect(listeners.size).toBe(0);
  });

  it("links straight away when the thread already exists", () => {
    const { links$, links, listeners } = harness(true);
    links$.register(thread, card);
    expect(links).toEqual([{ ref: thread, card }]);
    expect(links$.size()).toBe(0);
    expect(listeners.size).toBe(0);
  });

  it("keeps only the newest card for a draft opened from two cards", () => {
    const { links$, links, sendFirstMessage } = harness();
    links$.register(thread, card);
    links$.register(thread, { projectId: "1200", taskGid: "7777" });
    sendFirstMessage();
    expect(links.map((entry) => entry.card.taskGid)).toEqual(["7777"]);
  });

  it("tracks drafts independently", () => {
    const { links$, links, sendFirstMessage } = harness();
    links$.register(thread, card);
    links$.register({ environmentId: "env-1", threadId: "thread-2" }, card);
    links$.cancel({ environmentId: "env-1", threadId: "thread-2" });
    sendFirstMessage();
    expect(links.map((entry) => entry.ref.threadId)).toEqual(["thread-1"]);
  });
});

describe("the card's text in the composer", () => {
  const cardText = "Fix login\n\nOwner thread: x";

  it("fills a blank composer", () => {
    expect(mergeCardPrompt("", cardText)).toBe(cardText);
    expect(mergeCardPrompt("  \n", cardText)).toBe(cardText);
  });

  it("goes above text already typed instead of dropping or replacing it", () => {
    const merged = mergeCardPrompt("my own draft", cardText);
    expect(merged.startsWith(cardText)).toBe(true);
    expect(merged.endsWith("my own draft")).toBe(true);
  });

  it("is not added twice", () => {
    expect(mergeCardPrompt(cardText, cardText)).toBe(cardText);
  });
});
