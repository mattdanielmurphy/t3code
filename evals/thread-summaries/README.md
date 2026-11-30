# Thread summaries

Checks the rolling thread summary prompt (`buildSummaryPrompt`) and the Codex text generation path on synthetic conversations: a first summary, an incremental update, and a rewrite of a summary that has grown long. Run from `evals/` with a configured Codex login. The prompt lives in `apps/slub/threadSummaryContract.ts`:

```sh
node --env-file-if-exists=../.env thread-summaries/run.ts --model <model> --out runs/summary
node --env-file-if-exists=../.env thread-summaries/run.ts --model <model> --out runs/summary-new --baseline runs/summary/results.json
```

Use `--case <id> --samples 1` for a smoke run. By default the three cases run three times each (nine short model calls). Read `review.json` against each rubric before opening the answer key. Reject summaries that invent work, keep a reverted change as done, ignore the length target, or add a heading or preamble. Add a case when a real thread produces a bad summary.
