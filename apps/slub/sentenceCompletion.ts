import { insideCode } from "./composerProse";

type OnDeviceModel = {
  availability(): Promise<string>;
  create(): Promise<{
    prompt(
      input: { role: string; content: string; prefix?: boolean }[],
      options: { signal: AbortSignal },
    ): Promise<string>;
    destroy(): void;
  }>;
};

declare global {
  interface Window {
    slubSentence?: {
      correct?(word: string): Promise<string>;
      /**
       * Spelling memory. `putBack`: the person restored a word Slub had changed. `used`: they
       * finished typing a word. `undo`: they took back a teaching. Resolves true when the Mac was
       * just taught the word.
       */
      remember?(action: "putBack" | "used" | "undo", word: string): Promise<boolean>;
      complete(text: string): Promise<string>;
    };
  }
}

export function sentencePrompt(value: string) {
  const line = value.split("\n").at(-1) ?? "";
  if (/^\s*[/#>$@]|[:/\\@#={}<>]|\S{32}/.test(line) || insideCode(line)) return null;
  const text = line.trimStart().slice(-300);
  const words = text.trimEnd().split(/\s+/);
  if (words.length < 3 || text.length < 11 || !/[a-z’'] ?$/i.test(text)) return null;
  return text;
}

export function remainingSentence(prompt: string, completion: string, typed: string) {
  const suffix = completion.split(/[\r\n]/, 1)[0]!.trimEnd();
  if (!suffix || suffix.length > 220 || /[/\\@#<>{}`]|https?:|\w{25}/i.test(suffix)) return null;
  const full = prompt + suffix;
  if (!typed.startsWith(prompt) || !full.toLowerCase().startsWith(typed.toLowerCase())) return null;
  const rest = full.slice(typed.length);
  if (rest.trim().length < 7 || !/\p{L}.*\s+\p{L}/u.test(rest)) return null;
  return rest;
}

async function browserCompletion(text: string, model: OnDeviceModel) {
  if ((await model.availability()) !== "available") return "";
  const session = await model.create();
  try {
    const output = await session.prompt(
      [
        {
          role: "user",
          content:
            "Complete my unfinished message in my voice. Finish the entire current sentence, including any clauses after a comma. Do not answer it or start another sentence.",
        },
        { role: "assistant", content: text, prefix: true },
      ],
      { signal: AbortSignal.timeout(1500) },
    );
    const end = output.startsWith(text) ? output.slice(text.length) : output;
    return end && /^[a-z]/i.test(end) ? " " + end : end;
  } finally {
    session.destroy();
  }
}

export function sentenceEngine(host: Window) {
  const desktop = host.slubSentence;
  if (desktop) return (text: string) => desktop.complete(text);
  const browser = (host as Window & { LanguageModel?: OnDeviceModel }).LanguageModel;
  if (browser)
    return (text: string) => (text ? browserCompletion(text, browser) : Promise.resolve(""));
  return null;
}

// Start on word boundaries. A result can arrive several keys later and
// still be right. Never delay typing or show a result from a different edit.
export function sentenceRequests(
  engine: (text: string) => Promise<string>,
  show: (suffix: string) => void,
) {
  let revision = 0;
  let current = "";
  let running = false;
  let pending = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = "";
  async function request() {
    if (running || !pending) return;
    const prompt = pending;
    pending = "";
    const acceptedRevision = revision;
    running = true;
    last = prompt;
    try {
      const output = await engine(prompt);
      if (revision === acceptedRevision) {
        const suffix = remainingSentence(prompt, output, current);
        if (suffix) {
          pending = "";
          show(suffix);
        }
      }
    } catch {
      // The local runtime is optional. Keep the synchronous phrase matches.
    } finally {
      running = false;
      if (pending) void request();
    }
  }
  function cancel() {
    revision++;
    clearTimeout(timer);
    pending = current = last = "";
  }
  return {
    cancel,
    update(value: string) {
      const text = sentencePrompt(value);
      if (!text) return cancel();
      if (!text.startsWith(current)) cancel();
      current = text;
      clearTimeout(timer);
      pending = "";
      const next = text.trimEnd();
      if (next === last) return;
      const queue = () => {
        pending = next;
        void request();
      };
      if (text.endsWith(" ")) queue();
      else timer = setTimeout(queue, 85);
    },
  };
}
