// Run with bun and GROQ_API_KEY and/or OPENROUTER_API_KEY in the environment.
import { classifyAutoEffort } from "../../autoEffortClassifier.ts";
import { keyedProviders } from "../../classifierModels.ts";

const investigation = [
  { role: "user", text: "Investigate why the app's pairing flow fails and fix it." },
  { role: "assistant", text: "I'll take over your desktop and click through the pairing setup." },
];
const cases = [
  {
    // Reproduces a correction that Auto dismissed as "no actionable request".
    name: "redirect investigation",
    text: "I did NOT mean take over my computer! We own the app. I don't want you clicking around when you can do it with scripts.",
    history: investigation,
    expected: "high",
  },
  {
    name: "cancel investigation",
    text: "Stop here. I decided to leave this alone.",
    history: investigation,
    expected: "low",
  },
  {
    name: "small correction",
    text: "Actually, call it Overview.",
    history: [{ role: "user", text: "Rename the tab to Home." }],
    expected: "normal",
  },
  {
    name: "standalone reaction",
    text: "Mondays, ugh.",
    history: [],
    expected: "low",
  },
];

const providers = keyedProviders({
  groq: process.env.GROQ_API_KEY,
  openrouter: process.env.OPENROUTER_API_KEY,
});
if (providers.length === 0) {
  console.error("Set GROQ_API_KEY or OPENROUTER_API_KEY to run this eval.");
  process.exit(2);
}

for (const { provider, key } of providers) {
  for (const test of cases) {
    const decisions = await Promise.all(
      Array.from({ length: 3 }, () =>
        classifyAutoEffort({ ...test, keys: async () => ({ [provider]: key }) }),
      ),
    );
    const passes = decisions.filter(
      (decision) => decision.source === "model" && decision.tier === test.expected,
    ).length;
    const results = decisions.map((decision) => decision.failure ?? decision.tier);
    console.log(
      `${provider} / ${test.name}: ${passes}/3 picked ${test.expected} (${results.join(", ")})`,
    );
    if (passes < 2) process.exitCode = 1;
  }
}
