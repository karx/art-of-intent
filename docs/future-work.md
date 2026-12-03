---
published: false
title: "Wishlist — Art of Intent"
tags:
  - backlog
  - planning
description: "What is worth doing next, ordered by what blocks players or trust. Rebuilt on 2026-12-03 from the review-fixes sprint; shipped history lives in crystallized/BACKLOG_SHIPPED_2026.md."
date: 2026-12-03
layer: L1-Instance
maturity: BUDDING
para: Pipeline
---

# Wishlist

Sizes: S = under a day, M = a few days, L = needs its own pipeline doc. H numbers refer to [Hardening & Delight](projects/HARDENING_AND_DELIGHT.md).

## Now — finish the launch

Rules, indexes and functions were deployed on 2026-12-03. The frontend ships when the PR merges.

| # | Item | Size | Notes |
|---|---|---|---|
| 1 | Fix the Gemini key on `generateDailyWords` | S | It is rejected ("API key not valid") and differs from the working key on `artyGenerateHaiku`. Words still generate; enrichment does not. |
| 2 | Merge the review-fixes PR | S | Publishes the frontend via Netlify. |
| 3 | Move probe prompts off older `dailyWords` docs | S | Days enriched before the deploy still expose them. |
| 4 | Set `SERVER_LOG_START_DATE` a few days after the merge | S | Cached and mobile clients need to update first. A lost log write can then void a real win. |
| 5 | Leaderboard and wall filter on a server-written verified flag | S | Replaces the dropped `status` filter (plan 0.2). |
| 5a | Add `functions/.env` or Secret Manager as the one source of function config | M | Each function currently carries its own copy of the variables, which is how the keys drifted. |
| 5b | Upgrade `firebase-functions`; reconcile 6 indexes that exist only in the project | S | The deploy warned about both. |

## Next — trust and cost

| # | Item | Size | Needs |
|---|---|---|---|
| 6 | Per-player daily limit on `artyGenerateHaiku` (H10) | M | A number. Suggested: 50 on the project key, 200 on a player's own key. |
| 7 | App Check, monitor mode first (H11) | M | reCAPTCHA registration in the Firebase console; confirm Capacitor before enforcing. |
| 8 | HSTS and report-only CSP (H12) | S | |
| 9 | Alert on `nightly_enrichment_failed` | S | The log key exists; no alert policy does. |

## Gaps found while fixing

| # | Item | Size | Why |
|---|---|---|---|
| 10 | Tests for `functions/index.js` wiring | M | Attempt log, reveal callable and audit loop are only syntax and import checked. |
| 11 | Rules tests in CI | S | `firebase-tools` 14.25.0 failed to download its emulator here; pin or upgrade. |
| 12 | A reload after midnight loses an unfinished game | S | The local save is keyed by the day the page loaded. |
| 13 | Training Log for yesterday's practice replay | S | The reveal needs a saved session, which practice never writes. |
| 14 | Server-served haiku wall with moderation | M | Today's filter checks shape and links only. |
| 15 | Server-scored sessions | L | Sessions are still client-written; a throwaway finished game unlocks the reveal. |
| 16 | `trailEnd` should be `$state` | S | The one `svelte-check` warning. |

## Delight

| # | Item | Size |
|---|---|---|
| 17 | Link previews with the player's result: move the token out of `#` (H14) | L |
| 18 | Share to X (H15) | S |
| 19 | Streak grace day (H16) | S |
| 20 | Haiku wall entrance animation, win flourish (H17, H18) | S |
| 21 | Replace the streak emoji with a themed symbol (H20) | S |
| 22 | Apply the register tokens to the remaining literal sizes and colours | M |
| 23 | Result card QR code | S |

## Parked branches — decide keep or drop

| Branch | What it holds |
|---|---|
| `claude/art-intent-byom-integration-gcd86q` | Shared BYOM gateway endpoint, logging, cost export. Changes `userSettings` shape. |
| `claude/analyze-test-coverage-4Ln2B` | Puzzle rating and community gallery. |
| `kaaroViewer/iframe` | Viewer embed after victory. |
| `claude/arty-svg-widget-M1uy8` | Marked abandoned in its last commit. |
| `fix-cors-error`, `fix-gemini-model-endpoint-4792384017911743101` | Old fixes; probably obsolete, not checked. |

## Docs debt

- Most Areas and Resources got frontmatter but were not re-verified; their descriptions say so.
- Near-duplicate archive notes are grouped, not merged or deleted.
- `viz-dailywords-pipeline.html` sits untracked at the repo root: keep or delete.
