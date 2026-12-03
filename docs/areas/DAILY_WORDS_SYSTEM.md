---
published: false
title: "Daily Words System"
tags: [area, functions]
description: "How each day gets its words and enrichment, and how a partial night recovers."
date: 2026-12-03
layer: L2-System
maturity: BUDDING
para: Area
---

# Daily Words System

Code: `functions/index.js` (`generateDailyWords`, `generateWordsForDate`, `enrichDay`), `functions/nightly.js`, `functions/game-logic.js`.

## Words

One doc per UTC date, `dailyWords/{YYYY-MM-DD}`. The seed is the date as a number, so a date always yields the same 3 categories, one target word from each, and 5–7 blacklist words. There are 12 categories of 32 words each, except `seasons` with 24.

**Why seeded:** a re-run must not change words that players are already using.

## Enrichment

| Step | Calls | Writes |
|---|---|---|
| `dictionary` | 3, together | `dictionaryHaikus` |
| `evocability` | 3, together | `evocability` (whole-word leaks only) |
| `evaluation` | 4, in order | public part to `aiEvaluation`, probes to `dailyReveals/{date}` |

The two groups overlap. Evaluation waits for both. Each step leaves `enrichment.{step}` = `done` or `failed`.

## Schedule and recovery

`generateDailyWords` runs at 00:00, 01:00 and 02:00 UTC with a 300s timeout. The first creates the doc; later runs only finish steps that are not `done`. Failures log under `nightly_enrichment_failed`. `forceUpdateDailyWords` is the manual rebuild and rewrites the doc.

## Hints

After 3 attempts, unmatched target words show their category (`targetCategories`).
