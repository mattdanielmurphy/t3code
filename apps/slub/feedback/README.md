# Slub feedback backend (feedback.slub.cc)

A small Cloudflare Worker with a D1 database. It holds the anonymous "I think this should be the default" votes from the settings rows. Nothing is deployed yet.

## What a vote contains

The setting key, the value only when the app judged it safe (a boolean, number, enum or a structure with no free text), the app version, and a random install id. Nothing else: no IP is stored, no account, no device name. Free-text settings send the key alone.

## Endpoints

| Method | Path                         | Does                                                                                                  |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| POST   | `/vote`                      | Records or replaces this install's vote for a key. Body `{kind, key, value?, appVersion, installId}`. |
| DELETE | `/vote`                      | Withdraws it. Body `{kind, key, installId}`.                                                          |
| GET    | `/tallies?kind=default-vote` | Counts per key and value, newest first. Needs `Authorization: Bearer <tallies token>`.                |

`kind` is `default-vote` today. `poll` is accepted and stored the same way, ready for later; no app screen uses it yet. One vote per install, kind and key.

Read the votes:

```bash
curl -H "Authorization: Bearer $SLUB_FEEDBACK_TALLIES_TOKEN" https://feedback.slub.cc/tallies
```

## Before the first deploy

Everything below goes in `apps/slub/feedback/.env` (copy `.env.example`; git-ignored). The deploy script reads only this file.

1. **`CLOUDFLARE_ACCOUNT_ID`**: the shared Slub account that holds `slub.cc` (the account called "Tylermurphysound@gmail.com's Account").
2. **`CLOUDFLARE_API_TOKEN`**: an API token on that account with these permissions: _Account → Workers Scripts → Edit_, _Account → D1 → Edit_, _Zone → Workers Routes → Edit_ and _Zone → DNS → Edit_ for the `slub.cc` zone (the custom domain creates its DNS record).
3. **`SLUB_FEEDBACK_TALLIES_TOKEN`**: a long random string you make up (for example `openssl rand -hex 32`). It becomes the Worker secret `TALLIES_TOKEN`. Keep a copy to read tallies.

Then, from `apps/slub`:

```bash
bun run feedback:deploy
```

It creates the `slub-feedback` D1 database if missing, applies `feedback/schema.sql`, deploys the Worker to `feedback.slub.cc` and sets the secret. It runs `wrangler@4.20.0` through `bunx`, so the first run downloads it. The script has not been run against Cloudflare yet: expect to adjust it on the first real deploy.

## Not included

No rate limiting (add a Cloudflare rate-limiting rule on `/vote` if it is ever abused) and no retention job. Votes are anonymous, so there is nothing to export or delete per person.
