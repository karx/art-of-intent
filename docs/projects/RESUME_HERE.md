---
published: false
title: "Resume Here"
tags: [pipeline, handoff]
description: "State of the review-fixes work on 2026-12-04, what is waiting on whom, and what a new machine needs. Delete once the branch is merged and the open items are closed."
date: 2026-12-04
layer: L1-Instance
maturity: SEED
para: Pipeline
---

# Resume Here (2026-12-04)

## State

- Branch `kaaro/review-fixes` holds all unmerged work. `main` is still at `e96ed95` (2026-06-06).
- Firestore rules, indexes and six functions (Node 22) were deployed on 2026-12-03 from this branch.
- The frontend ships when the PR merges: https://github.com/karx/art-of-intent/compare/main...kaaro/review-fixes?expand=1

## Waiting on the owner

1. **Nightly Gemini key.** `generateDailyWords` failed on 2026-12-03 with "API key not valid". Its `GEMINI_API_KEY` differs from the one on `artyGenerateHaiku`, last logged working on 2026-11-30. Decide: copy the working key, or set a new one. No keys were changed.
2. **Play one prompt on the live site.** After the deploy only unauthenticated rejections were checked.
3. **Merge the PR.**
4. **Plan 3B:** a daily haiku limit (suggested 50 on the project key, 200 on a player's own) and reCAPTCHA registration for App Check.

## After that

See the [wishlist](../future-work.md) and the [plan](REVIEW_FIXES_AND_GARDEN.md). Leave `SERVER_LOG_START_DATE` unset until a few days after the merge.

## New machine setup

```bash
git fetch && git checkout kaaro/review-fixes
cd frontend && npm install
cd ../functions && npm install      # Node 22
firebase login
```

- Gates are listed in [Contributing](../CONTRIBUTING.md).
- Deploys worked without a `functions/.env`: the Firebase CLI kept each function's variables. Adding a partial `.env` would change that, so include every variable if you create one.
- Rules tests need Java. Here `npm run test:rules` could not download its emulator, so a cached emulator jar was started by hand with `FIRESTORE_EMULATOR_HOST` set.
- The UI screenshot harness (faked Firebase modules plus a Playwright script) lived in a temporary folder and is not in the repo.
- `viz-dailywords-pipeline.html` is untracked on the original machine only.

## Review pages (private)

- Plan and progress: https://claude.ai/artifact/4UE4iBJQtknjSU8fh7LxtU
- UI flow screenshots: https://claude.ai/artifact/TkE1JnoDR3h9CsjHEVA67f
