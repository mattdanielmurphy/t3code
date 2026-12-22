# Auto thinking effort audit (2026-12-21)

Read-only. No routing, settings or GPT quota touched. Source: local `statev2.sqlite` run table, counts only, no prompt text.

## Code/policy truth

- Tier comes from the classifier prompt (`apps/slub/autoEffortClassifier.ts`). It sees the new prompt, attachments and a little history. It sees no quota, model or provider. The old "lots of tokens to burn" wording exists only in `apps/slub/IDEAS.md` (history) and is never read into any prompt: not consumed.
- Mapping (`thinkingEffort.ts`): Claude and non-Sol Codex use low->low, normal->model default, high->high, top->xhigh.
- **Sol override (`SOL_AUTO_EFFORT`, commits ae8a690e03 and ad0d0f7875, Dec 8-9):** low->high, normal->high, high->xhigh, top->xhigh, for every `gpt-*-sol`. This is the actual "burn tokens" bias. Sol Auto has no low or medium, and the broad classifier "high" tier (build, change, debug, investigate, multi-ask) becomes xhigh.
- Fallback (no key, timeout) never goes below normal. Quota is not an input anywhere in effort selection.

## Observed (runs with effort recorded; Nov 28 - Dec 21, 4,472 runs total)

- Auto-marked runs: ~1,220 (31 are continuations). Opus 850, Sol 285, Fable 83, Astra 23, Sonnet 8.
- Sol Auto (Dec 7-10, 285 runs): medium 28%, high 28%, xhigh 41%. The medium runs predate the Dec 9 floor.
- Opus Auto (mostly Nov 28 - Dec 6, older classifier): low 38%, medium 29%, high 31%. That is a far lower distribution than Sol, so effort differs by model mainly because of the override, not task mix.
- Astra Auto (Dec 17-20, 23 runs): high 16, low 7, no xhigh. Too few to judge.
- **Since Dec 11, only 45 of ~1,760 effort-bearing runs are Auto-marked.** Typical creation sources: agent/MCP threads (unmarked, explicit effort, mostly high/xhigh), user web threads (648 unmarked vs 18 auto). `slubEffortAppDefault` is `medium`. So most current effort is explicit or default, not Auto. Whether marker loss or real choice explains this is unknown.

## Unknowns

- Outcomes and rework per effort level: not recorded. Prompt difficulty is not stored, so no simple-vs-hard examples beyond classifier reason strings (not reported here).
- Why unmarked runs dominate after Dec 11 (locks, picks, agent-supplied effort, or marker not persisted).
- Whether the classifier's "high" is too broad; no labelled outcomes exist.

## Recommendation

1. **Biggest fix: remove `SOL_AUTO_EFFORT`.** Let Sol follow the same ladder as other models: low->low (or medium), normal->model default, high->high, top->xhigh. Keep xhigh for "top" and explicit hard-incident signals only.
2. Calibrate per model: set Sol, Astra, Opus and Fable defaults separately in `AUTO_EFFORT_LEVELS`, and do not assume equivalent labels across models.
3. Keep the never-low guards (real-system checks, "why/how" surprises, corrections) because a Mac incident was under-routed before.
4. Quota-aware: feed the existing quota reading into resolution. When a model's window is high, cap "high" at high and drop xhigh to high unless the prompt says to think hard. When quota is plentiful, allow xhigh for the top tier only.
5. Add per-run telemetry (tier, selected, applied, source, quota pct) so outcomes can be reviewed. Today the log line has tier and source but not the applied level or the model.
6. Test with offline fixtures (`apps/slub/tests/evals/autoEffortCorrections.ts`), not by replaying on Sol.
