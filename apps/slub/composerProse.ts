import { correctTypedWord } from "./dictationCorrections";
import { predictedWords } from "./inlinePrediction";
import rules from "./proseRules.json" with { type: "json" };
import { continuations, vocabulary } from "./predictionTable";

const emoji = new Map(Object.entries(rules.emoji));
const shortcuts = new Map(Object.entries(rules.shortcuts));
const properNames = new Map(Object.entries(rules.names));

// Names typed in ALL CAPS are emphasis, not acronyms (Matt, 2026-12-18: "I'm clearly talking about
// Claude Opus, which is not an acronym. It's a name."): OPUS becomes *Opus*, MATT *Matt*. Only names
// that aren't also everyday words; MARK, APPLE, SLACK, CHROME and the like stay as typed. The model
// names win over their everyday meanings (opus, sonnet, haiku, fable): in Slub they mean the models.
const names =
  "Opus Sonnet Haiku Fable Claude Codex Gemini ChatGPT OpenAI Hootie " +
  "Matt Matthew Tyler Kristy Alice Andrew Anna Anthony Charlie Chris Daniel David Emma James Jessica John Joseph Lisa Mary Michael Peter Robert Sarah Steve Thomas William " +
  "London Paris Edmonton Alberta Vancouver Canada America Europe England India Japan " +
  "Google Microsoft Android iPhone iPad Facebook Instagram Twitter YouTube";
export const nameCasing = new Map(
  [...names.split(" "), ...properNames.values()].map((name) => [name.toLowerCase(), name]),
);

// Names and products also occur in the prediction corpus as ordinary lowercase words.
const protectedNames =
  "MATT MATTHEW TYLER KRISTY ALICE AMY ANDREW ANNA ANNE ANTHONY ALEX BEN BOB CHARLIE CHRIS DAN DANIEL DAVID EMMA JACK JAMES JANE JESSICA JOHN JOSEPH KATE LISA MARK MARY MICHAEL MIKE PETER ROBERT SAM SARAH STEVE THOMAS TOM WILLIAM LONDON PARIS EDMONTON ALBERTA VANCOUVER CANADA AMERICA EUROPE ENGLAND CHINA INDIA JAPAN GOOGLE APPLE AMAZON MICROSOFT ANDROID IPHONE IPAD SLACK FACEBOOK INSTAGRAM TWITTER YOUTUBE CHROME SAFARI CLAUDE GEMINI OPENAI";

// The same lists are embedded in the native editor at staging time. Never
// downcase an unfamiliar capitalized identifier on the strength of its shape.
const protectedWords = new Set(
  (
    "AI API APIS ARM ASCII ASAP ATM AWS BBC BTW CAD CEO CIA CLI CPU CSS CSV DB DNS DOM FAQ FBI GIF GPS GPT GPU GUI HTML HTTP HTTPS HUD IDE IM IO IOS IP JSON JWT LAN LED LLC LOL LLM MAC MCP MIT MVP NASA NDA NFC OMG PDF PNG PR RAM REST RGB ROM RSS SDK SEO SIM SMS SQL SSH SSL SVG TCP TLS TODO TV UI UK URL USA USB UTC UX VPN VPS TTS STT RPC IPC XML ZIP " +
    "ABT CDN CI CMD DIY DRM EOF ENV ETA EXE FTP FYI GET HEAD HOME ID IDS IRC ISO JPG JS KEY LOG MD MIN NET NFC NULL OK OS PATH PIN POST PUT RAW REDIS ROOT SHA SID SLUB SMTP STD TCP TBD TMP TS TXT UID UNIX USER UUID USB VAR WAN WIFI YAML " +
    protectedNames +
    " " +
    // Acronyms from the prediction vocabulary, so ALL-CAPS HDMI stays HDMI instead of becoming emphasis.
    "AAA AAC ABC ACLU ADB ADC ADHD AFAIK AGI AGP AOL APR APY ASL ASM ATMS ATP ATT ATX AVG AVI BBB BBQ BCE BDSM BMI BMW BOFA BPM BRB BSD BSOD BTC CBBC CBC CBS CBT CCS CCTV CDC CDS CEOS CGI CMOS CMS CMV CNC CNN CPA CPI CPP CPR CPUS CRA CRM CRT CRUD CSI CSR CTA CTRL CUDA CVE CVS DDOS DDR DEA DHCP DLC DLL DMCA DMT DMV DNA DNC DND DOA DOI DPI DSL DSLR DUI DVD DVDS DVI ECC ECG ECS EDM EDU EMA EMT EPA EPS ERP ESATA ESC ESG ESL ESPN ESRB ETF ETFS EULA EVGA FAFSA FCC FDA FDIC FHA FIFA FLAC FML FPS FSB FSM FTC FTFY FTL FTW FWB FWIW GBA GCC GDP GDPR GFX GFY GHZ GMO GOP GPA GPL GPUS GSM GTA GTFO GTK GTS GTX HBO HCL HDD HDDS HDMI HDR HDTV HFCS HIPAA HIV HOA HPV HSA HSBC HTC HTPC HVAC IBM IBS IDK IEEE IELTS IGN III IIRC IIS IMDB IMF IMHO IMO IOT IPA IPO IRL IRS ISP ISPS ITT ITU ITV ITX IUD JFK JPEG JRPG JSX JVM KBPS KDE KFC KPI KPIS LCD LGBT LGBTQ LMAO LMFAO LPT LSD LSTM LTD LTE LVL MBA MBP MBPS MBTI MCQ MCQS MDMA MGS MHZ MIDI MKV MLA MLB MMA MMO MMOS MPG MPH MRI MSC MSG MSI MSN MTV MVC MYSQL NATO NBA NBC NCAA NFL NFT NHL NHS NLP NPC NPCS NPM NPR NSA NTFS NVM NYC NYT OCD OCR OEM OMFG ORM OSX OTC OTOH PBS PCB PCI PCIE PCP PCS PCT PDFS PHD PHP PMS POV PPL PPT PSA PSN PSP PSU PSUS PTSD PVC PVP RFID RMA RNA ROFL RPG RPGS RPM RSA RSI RTS RTX SATA SCOTUS SDL SDLC SFW SLI SMH SNES SNL SSD SSDS SSN STDS STFU SVN TBH TFSA THC TLDR TMNT TSA TSX UCLA UDP UEFI UFC UFO UML USAA USC USDT USPS USR USSR UTF VBA VGA VHS VII VIII VLC VMS VOIP VPNS VRAM WASM WAV WPF WRT WSL WWE WWI WWII WWW XBL XBMC XKCD XLR XLSX XOR XXX YMMV YNAB YOLO ZFS"
  )
    .toLowerCase()
    .split(" ")
    .concat([...nameCasing.keys(), ...shortcuts.keys()]),
);
export const literalWords = new Set([
  ...protectedWords,
  "max", // Allow MAX as emphasis while keeping lowercase max safe from spelling substitutions.
  ..."fuck fucking fucked fucker fuckers shit shitty bullshit damn goddamn bitch asshole crap hell piss pissed dick ass sucks slub cotypist".split(
    " ",
  ),
]);
const predictionWords = vocabulary.split(" ");
export const emphasisWords = new Set(
  [
    ...predictionWords,
    // The prediction extract suppresses profanities and some words used in insults.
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
const lowerNames = new Set(protectedNames.toLowerCase().split(" "));
// A name-shaped stem can occur inside an ordinary compound. This does not
// change how the same stem is treated as a standalone capitalized word.
export const compoundNameStems = new Set(predictionWords.filter((word) => lowerNames.has(word)));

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

export function proseWord(line: string) {
  const match = /(?:^|[\s("“[])([A-Za-z]+(?:['’][A-Za-z]+)?)$/u.exec(line);
  const word = match?.[1];
  if (
    !word ||
    /^\s*(?:[/#>@]|\$(?![0-9]|\.[0-9])|(?:git|bun|cd|echo|curl|sudo|const|var|func|import|export|def|return|pip|ls|mkdir|ssh|python|python3|docker|node|xcodebuild)(?:\s|$))/.test(
      line,
    ) ||
    insideCode(line)
  )
    return null;
  return word;
}

// Literal words are still looked up: the Mac may know their capitals (ios is iOS, iphone iPhone).
// `spellingFix` then refuses anything but a change of case for them.
export function spellingWord(line: string) {
  const word = proseWord(line);
  if (!word || !/^[A-Za-z][a-z]{2,23}$/.test(word)) return null;
  const lower = word.toLowerCase();
  if (
    emoji.has(lower) ||
    shortcuts.has(lower) ||
    properNames.has(lower) ||
    contractions.has(lower) ||
    lower === "lets"
  )
    return null;
  if (word !== lower && !sentenceStart(line.slice(0, -word.length))) return null;
  return lower;
}

/**
 * What the spelling helper may change `lower` to. Different letters must come back all lowercase,
 * and never for a literal word. Capitals are kept only when the letters are the same (macos to
 * macOS, github to GitHub), so a name keeps the Mac's own casing.
 */
export function spellingFix(lower: string, spelling: string | undefined) {
  if (!spelling || spelling === lower) return undefined;
  if (spelling.toLowerCase() === lower) return /^[A-Za-z]+$/.test(spelling) ? spelling : undefined;
  return /^[a-z]+$/.test(spelling) && !literalWords.has(lower) ? spelling : undefined;
}

export function sentenceStart(prefix: string) {
  return /(?:^|[.!?]["'’”)*]*)[\s("“]*$/.test(prefix);
}

// A short article or conjunction alone is ambiguous. Extend a recognized word
// only into an uninterrupted run of keys from this editor, never a pasted prefix.
export const emphasisLead = /(?:^| )((?:OR )?AN? |OR )$/;
// The caret can be inside a link label, quote or manual span before its closing marker exists.
export const literalPrefix =
  // oxlint-disable-next-line no-useless-escape -- ICU treats a bare [ as a nested set in this shared expression.
  /(?:\[(?!(?:i |i\x27m |idk |why |if |I |I\x27m |I don[\x27’]t know ))[^\[\]]*|(?:^|\s)(?:"[^"]*|“[^”]*|\*{1,2}[^*\s][^*]*|_{1,2}[^_\s][^_]*|~~[^~]*|<u>[^<]*))$/;

// Ambiguous short words need evidence from the preceding phrase. Use the local
// prediction table's first choice for "of", supplemented by common constructions.
// Keep this pattern compatible with both JavaScript and Foundation.
const beforeOf = continuations
  .split("\n")
  .filter((entry) => /^[a-z]+:\d+ of(?: |$)/.test(entry))
  .map((entry) => entry.split(":")[0]);
export const contextualEmphasis = new RegExp(
  String.raw`(?:^|\s)(?:` +
    [
      `(?:${beforeOf.join("|")}|all|both|each|half|many|much|more|few|several|cup|glass|side|point|name|middle|because|aware|scared|made|heard|thinking)\\*? +of`,
      "for +me",
      "(?:give|tell|show|let|help|send|ask|remind|teach) +(?:us|me)",
      "(?:fix|make|do|did|does|try|put|keep|change|move|delete|use|want|need) +it",
      "(?:should|would|could|can|will|must|might|to) +be",
      "i +am",
      "(?:just|same|long|soon|such|known) +as",
    ].join("|") +
    ")$",
  "i",
);

export const contextualIts =
  /(?:^|\s)((?:Its|its) (?:a|an|been|not|going to|time to|hard to|easy to|nice to|worth it|working now|up to))$/;

// These spellings have both an ordinary English reading and a common all-caps reading.
// The values describe evidence for the English reading in the keyboard's next-word model.
const ambiguousCapitals = new Map([
  ["it", new Set(["it"])],
  ["us", new Set(["us"])],
  ["who", new Set(["who", "whom", "what", "which"])],
  ["rest", new Set(["rest"])],
]);
const quantity = new Set(["some", "enough", "little", "less", "more", "much"]);
const personalObjects = new Set(["me", "him", "her", "them"]);

function contextualCapital(word: string, prefix: string, following: string) {
  if (sentenceStart(prefix)) return false;
  const next = /^\s*([a-z]+)/i.exec(following)?.[1];
  if (next && /^[A-Z]{2,}s?$/.test(next) && protectedWords.has(next.toLowerCase())) return false;

  // Use up to two completed words from this clause. The local table stores a ranked,
  // truncated prediction, so an absent continuation is weak evidence by itself.
  const context = /\b([a-z]+(?:['’][a-z]+)?)(?: +([a-z]+(?:['’][a-z]+)?))? +$/i.exec(
    prefix.slice(-80),
  );
  const [, first, second] = context ?? [];
  if (!first) return false;
  const fold = (value: string) => value.toLowerCase().replaceAll("’", "'");
  const previous = fold(second ?? first);
  if (word === "rest" && quantity.has(previous)) return true;

  const predictions =
    (second ? predictedWords(`${fold(first)} ${previous}`) : undefined) ?? predictedWords(previous);
  if (!predictions) return false;
  const evidence = ambiguousCapitals.get(word)!;
  // A leading object pronoun gives evidence for "us" even when this short
  // prediction row has space only for a more frequent pronoun such as "me".
  return (
    predictions.some((candidate) => evidence.has(candidate)) ||
    (word === "us" && personalObjects.has(predictions[0] ?? ""))
  );
}

function ordinaryCapital(word: string) {
  if (emphasisWords.has(word)) return true;
  if (protectedWords.has(word) || !/^[a-z]{5,24}$/.test(word)) return false;

  // The prediction vocabulary is finite. Recognize a regular inflection or a
  // compound from independently attested stems, even when the whole word is absent.
  const stem = word.replace(/(?:s|ed|ing)$/, "");
  if (stem !== word && stem.length >= 4 && emphasisWords.has(stem)) return true;
  for (const base of stem === word ? [word] : [word, stem]) {
    for (let split = 3; split <= base.length - 3; split++) {
      const left = base.slice(0, split);
      const right = base.slice(split);
      if (
        (emphasisWords.has(left) && (emphasisWords.has(right) || compoundNameStems.has(right))) ||
        (compoundNameStems.has(left) && emphasisWords.has(right))
      )
        return true;
    }
  }
  return false;
}

export function proseEdit(line: string, spelling?: string, typedLength?: number, following = "") {
  const word = proseWord(line);
  if (!word) return null;
  const lower = word.toLowerCase();
  const reaction = emoji.get(lower);
  if (reaction) {
    if (word.length > (typedLength ?? word.length) || literalPrefix.test(line)) return null;
    return { length: word.length, text: reaction, emphasis: false, reaction: true };
  }
  const prefix = line.slice(0, -word.length);
  const uppercase = word.length > 1 && word === word.toUpperCase();
  const name = uppercase ? nameCasing.get(lower) : undefined;
  const emphasis =
    name !== undefined ||
    (uppercase &&
      (ambiguousCapitals.has(lower)
        ? contextualCapital(lower, prefix, following)
        : ordinaryCapital(lower.replaceAll("’", "'")) ||
          (word.length === 2 && contextualEmphasis.test(line))));
  const shortcut = !emphasis ? shortcuts.get(lower) : undefined;
  if (
    !emphasis &&
    !shortcut &&
    word.length <= (typedLength ?? word.length) &&
    !literalPrefix.test(line)
  ) {
    const corrected = correctTypedWord(word);
    if (corrected) return { length: word.length, text: corrected, emphasis: false };
  }
  if (!emphasis && !/^[a-z][a-z'’]*$|^[A-Z][a-z'’]+$/.test(word)) return null;
  if (emphasis && (word.length > (typedLength ?? word.length) || literalPrefix.test(line)))
    return null;
  const candidate = emphasis ? (emphasisLead.exec(prefix)?.[1] ?? "") : "";
  const lead = candidate.length + word.length <= (typedLength ?? 0) ? candidate : "";
  const start = sentenceStart(line.slice(0, -word.length - lead.length));
  if (lower === "lets" && !start && !emphasis) return null;
  const proper = !emphasis ? properNames.get(lower) : undefined;
  if ((proper || shortcut) && word.length > (typedLength ?? word.length)) return null;
  const fix =
    emphasis || contractions.has(lower) || shortcut || proper
      ? undefined
      : spellingFix(lower, spelling);
  // The Mac's capitals for the same letters stand as they are, like a name's.
  const cased = !!proper || (fix !== undefined && fix !== fix.toLowerCase());
  let text =
    shortcut ?? proper ?? contractions.get(lower) ?? name ?? (emphasis ? lower : fix || word);
  if (lead) text = lead.toLowerCase() + text;
  // A name keeps its own casing (iPhone stays iPhone at the start of a sentence).
  if (
    !cased &&
    ((start && (lead || !name)) ||
      (!emphasis && /^[A-Z]/.test(word)) ||
      /^i(?:['’](?:m|d|ve|ll))?$/i.test(text))
  ) {
    text = text[0]!.toUpperCase() + text.slice(1);
  }
  return emphasis || text !== word ? { length: lead.length + word.length, text, emphasis } : null;
}
