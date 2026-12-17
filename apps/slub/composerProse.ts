import { vocabulary } from "./predictionTable";

// The same lists are embedded in the native editor at staging time. Never
// downcase an unfamiliar capitalized identifier on the strength of its shape.
const protectedWords = new Set(
  (
    "AI API APIS ARM ASCII ASAP ATM AWS BBC BTW CAD CEO CIA CLI CPU CSS CSV DB DNS DOM FAQ FBI GIF GPS GPT GPU GUI HTML HTTP HTTPS HUD IDE IM IO IOS IP JSON JWT LAN LED LLC LOL LLM MAC MCP MIT MVP NASA NDA NFC OMG PDF PNG PR RAM REST RGB ROM RSS SDK SEO SIM SMS SQL SSH SSL SVG TCP TLS TODO TV UI UK URL USA USB UTC UX VPN VPS TTS STT RPC IPC XML ZIP " +
    "ABT CDN CI CMD DIY DRM EOF ENV ETA EXE FTP FYI GET HEAD HOME ID IDS IRC ISO JPG JS KEY LOG MAX MD MIN NET NFC NULL OK OS PATH PIN POST PUT RAW REDIS ROOT SHA SID SLUB SMTP STD TCP TBD TMP TS TXT UID UNIX USER UUID USB VAR WAN WIFI YAML"
  )
    .toLowerCase()
    .split(" "),
);
export const emphasisWords = new Set(
  [
    ...vocabulary.split(" "),
    "hell",
    "damn",
    "hate",
    "stupid",
    "shit",
    "fuck",
    "fucking",
    "super",
    "sloppily",
    "literally",
    "seriously",
    "absolutely",
    "incredibly",
    "unbelievably",
    "ridiculously",
    "freaking",
    "exactly",
    "actually",
    "definitely",
  ].filter(
    (word) =>
      /^(?:[a-z]{3,}|[a-z]+'[a-z]+|is|so|no|do|my|we|if|to|in|up)$/.test(word) &&
      !protectedWords.has(word),
  ),
);

export const contractions = new Map(
  "I'm I've don't didn't doesn't can't couldn't won't wouldn't shouldn't hasn't haven't hadn't isn't aren't wasn't weren't mustn't mightn't needn't couldn't've would've should've could've might've must've you're you've you'll they'd they're they've they'll we've that's what's who's where's when's why's how's there's here's let's she's he's it'd it'll ain't"
    .split(" ")
    .map((word) => [word.toLowerCase().replaceAll("'", ""), word]),
);

export function insideCode(prefix: string) {
  let width = 0;
  for (const [ticks] of prefix.matchAll(/(?<![\\`])`+/g)) {
    if (!width) width = ticks.length;
    else if (width === ticks.length) width = 0;
  }
  return width !== 0;
}

export function proseEdit(line: string) {
  const match = /(?:^|[\s("“])([A-Za-z]+(?:['’][A-Za-z]+)?)$/u.exec(line);
  const word = match?.[1];
  if (
    !word ||
    /^\s*(?:[/#>$@]|(?:git|bun|cd|echo|curl|sudo|const|var|func|import|export|def|return|pip|ls|mkdir|ssh|python|python3|docker|node|xcodebuild)(?:\s|$))/.test(
      line,
    ) ||
    insideCode(line)
  )
    return null;
  const lower = word.toLowerCase();
  const emphasis = word === word.toUpperCase() && emphasisWords.has(lower.replaceAll("’", "'"));
  if (!emphasis && !/^[a-z][a-z'’]*$|^[A-Z][a-z'’]+$/.test(word)) return null;
  const prefix = line.slice(0, -word.length);
  const start = /(?:^|[.!?]["'’”)]*)[\s("“]*$/.test(prefix);
  if (lower === "lets" && !start && !emphasis) return null;
  let text = contractions.get(lower) ?? (emphasis ? lower : word);
  if (start || (!emphasis && /^[A-Z]/.test(word)) || /^i(?:['’](?:m|d|ve|ll))?$/i.test(text)) {
    text = text[0]!.toUpperCase() + text.slice(1);
  }
  return emphasis || text !== word ? { length: word.length, text, emphasis } : null;
}
