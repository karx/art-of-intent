---
published: false
title: "Pipeline — Hardening & Delight: Post-Review Phase Plan"
tags:
  - pipeline
  - planning
  - security
  - growth
description: "Phase plan addressing the kaaro/grok-goes-burr code review findings (audit gap, practice-mode leak, date bugs) plus low-hanging fixes, industry-standard gaps (CSP, rate limiting, App Check, error tracking), and delight opportunities (dynamic OG cards, streak freeze, share-to-X). Amended 2026-09-22 against the live generateWordsForDate pipeline."
date: 2026-09-14
updated: 2026-09-22
layer: L1-Instance
maturity: SEED
para: Pipeline
status: superseded
---

# Pipeline — Hardening & Delight

**Branch:** `kaaro/grok-goes-burr` (or a follow-on branch off it — see notes per phase)
**Source:** full-branch code review (`/code-review high main...kaaro/grok-goes-burr`) + manual pass against `docs/data-model.md`, `docs/future-work.md`, and the `kaaro-design` skill (Register B / CRT Phosphor).

## Grounding

The Next Five sprint (`docs/crystallized/NEXT_FIVE_SPRINT.md`) shipped audit, Training Log,
You-vs-Arty, evocability, and doc refresh — all TDD, all tested. Review found the audit's
core premise incomplete (it doesn't catch the exact tampering it exists to catch), plus a
handful of display bugs, one operational risk, and several gaps against what a public,
score-bearing web game should have (rate limiting, CSP, error tracking, App Check).
None of this blocks Next Five's own scope — it's a follow-on pipeline.

`docs/areas/DAILY_WORDS_SYSTEM.md` is not a source for this pipeline. It still describes a 4-category, 60-word pool generated in the browser. The live generator is `generateWordsForDate` in `functions/index.js` (12 categories; 32 words each except `seasons`, which has 24; Firestore; Gemini enrichment). Its own header comment says the enrichment steps run "concurrently"; they do not.

---

## How `dailyWords` actually runs (2026-09-22)

One Firestore doc per UTC date, `dailyWords/{YYYY-MM-DD}` in database `alpha`. Players, the haiku callable, and the nightly job all key off that id. Nothing else repairs a partial doc.

### Nightly write — `generateDailyWords`, 00:00 UTC, `timeoutSeconds: 120`

1. If the doc already exists, return. Existence means "words were chosen," not "enrichment finished."
2. Otherwise `generateWordsForDate`:
   - Seed is `parseInt(YYYYMMDD)`, not the locale date string. Same date always picks the same 3 categories, 1 target word each, and 5–7 blacklist words. The Gemini prose is not deterministic.
   - `doc.set()` writes the core fields immediately: `date`, `seed`, `targetWords`, `targetCategories`, `blacklistWords`, `createdAt`, `version`, `wordPoolVersion`. This replaces the whole doc.
   - Then three sequential steps, each in its own try/catch that logs and continues. A failed night still returns success.
     1. **Dictionary haikus** — 3 calls, one per word, raw `fetch` to Gemini. "Write 10 haikus that must contain the word." `embeddabilityCount` is how many of those actually did (substring). Partial maps are written; a word that throws is skipped.
     2. **Evocability** — 3 calls via `routeToProvider`. "Write 10 haikus about the category; do not use the word." `evocabilityCount` is how many leaked it (`countEvocabilityHits`, also substring). Same per-word skip.
     3. **AI evaluation** — 4 calls, and these are genuinely ordered. Zero-shot writes a prompt then plays it against `buildSystemInstruction`. One-shot sees that result and tries again. `deriveWordDifficulty` folds both probes plus the two counts above into `aiEvaluation` (low = matched zero-shot, medium = matched only after feedback, high = matched neither; scores are count/10 or null when that probe is missing).
   - Budget comment in code: 3 + 3 + 4 = 10 Gemini calls, all sequential. Only the two groups of 3 are independent of each other. Evaluation must wait on both, and one-shot must wait on zero-shot.

The only recovery is `forceUpdateDailyWords` (admin callable, `timeoutSeconds: 300`). It does not check existence. It calls the same function, so `set()` wipes enrichment and the 10 calls run again.

A timeout or a crash after `set()` is permanent. The next midnight sees the doc and leaves. A platform retry of the same invocation, if one happens, does the same. The outer catches make a total Gemini failure look like a clean run. That is the operational bug behind items 7 and 9 — not merely a short timeout.

### 00:30 UTC — `auditDailySessions` (separate pipeline)

Reads `sessions` where `gameDate` is yesterday. Recomputes score fields from client-written `attemptsData`. Does not read or write `dailyWords`. A tampered score can sit on the leaderboard until this sweep (`timeoutSeconds: 300`). Phase 0 closed the hole where `matchedWords` disagreed with `foundWords`. It still trusts `foundWords`; it does not replay haiku text.

### Player read path

- The game client reads `dailyWords/{today}` (or a practice date) for `targetWords`, `targetCategories`, `blacklistWords`, and `aiEvaluation`. Match detection is client-side substring on Arty's reply. The server does not score the attempt.
- `artyGenerateHaiku` loads the same doc again and builds the system prompt itself. The client cannot supply words. No auth-user daily cap. `maxInstances: 10` caps concurrency, not spend. Built-in Gemini is the fallback; BYOM spends the player's key.
- Practice (`?practice=1`) picks a random UTC date in the last 60 days, re-rolls up to 4 times if that doc is missing, and passes `gameDate` on the callable. `isValidArchiveDate` rejects today and the future. Practice does not write `sessions` or the local streak. The result link carries `p: true`. The share-card SVG does not.
- Training Log formats `aiEvaluation`. On restore, a missing evaluation re-reads the doc every load and writes null back to localStorage.
- Leaderboard reads `dailyWords` for the day's word list, and `sessions` for scores. Insights takes target words off session docs, not off `dailyWords`. The haiku wall is winning player haikus from `sessions`. Dictionary haikus never reach the wall.

### What is not on this pipeline

Streak and streak-grace live in `localStorage` (`aoi_streak`), not in Firestore. Result links are a client-encoded `#r=` hash. Crawlers never send that hash, so unfurl is always the static OG image.

---

## Phase 0 — Ship Blockers ✅ DONE (2026-09-14)

Both quietly defeat a feature whose entire job is the thing they fail to do. Fix before this branch (or its next descendant) reaches `main`.

> **Status:** Both items implemented, TDD (red confirmed before the fix). Committed
> 2026-09-22 as two commits on this branch. Re-run that day: 83 `functions` tests,
> 180 frontend tests. `svelte-check` was not re-run. Share-card SVG still has no
> practice marker — see item 3.

1. ✅ **Audit doesn't verify `matchedWords`** — `functions/game-logic.js` `auditSession`
   recomputes `attempts`/`totalTokens`/`efficiencyScore` from `attemptsData`, but trusts
   `sessionDoc.matchedWords` as-is instead of deriving it from the union of `foundWords`
   across `attemptsData`. A forged session (client-writable per Firestore rules) with fake
   `matchedWords` + internally-consistent fake `attemptsData` passes untouched. Fix: derive
   expected `matchedWords` from `attemptsData[].foundWords`, compare, correct.
   *Done: `matchedWords`/`matchedWordsCount` now audited alongside the rest; 3 new tests
   (forged win, order-independence, violation-attempt matches still count).*
2. ✅ **Practice-mode results leak as ranked shares** — `+page.svelte`'s `Copy Link` button
   isn't gated by `practiceMode` (every other footprint — session/streak/leaderboard — is),
   and `ResultPayload` has no practice flag. Fix: add `p?: true` to the payload, gate or
   relabel the button, and render a "PRACTICE" marker on the shared-result view.
   *Done: `p?: true` added to `ResultPayload` (mirrors `c`), validated in `isValidPayload`,
   set from `practiceMode` in `buildResultUrl()`, rendered as a PRACTICE badge + relabeled
   CTA on the shared-result view, and the button gets a clarifying tooltip.*

## Phase 1 — Correctness Cleanup (small, local, existing test style)

3. **Share card shows the wrong day, and practice still looks ranked on the card.**
   `buildCardData()` hardcodes `date: today`. `buildResultUrl()` uses
   `gameState.currentDate ?? today`. A practice round or a tab that crossed midnight
   downloads a card dated today. The result link carries `p: true`; the SVG has no
   practice marker, so the image Phase 0 cared about is still an unranked run wearing
   today's date. Stamp the game date, and mark practice on the card the same way the
   link already does.
4. **`isValidPayload` doesn't validate internal consistency** — `result-url.ts`. A
   malformed token (`w: []` against `n: 3`, or `r: 'W'` with `m < n`) decodes as valid
   and renders a broken card. Require `w.length === n`, popcount(`w`) === `m`,
   `r === 'W'` iff `m === n`, and `s` equal to `computeEfficiencyScore` from `a`, `t`,
   `r`, and `c` (null on a loss or a cheat). The token already carries those inputs.
5. **`advanceStreak` has no negative-gap guard** — `streak.ts`. Any gap other than 0 or
   1 falls through to `{ lastPlayed: today, streak: 1 }`. A stale tab whose "today" is
   before `lastPlayed` resets the streak and moves `lastPlayed` backward. Return the
   existing record when `gap < 0` (do not write). `displayStreak` already hides a
   negative gap, so the stale tab shows nothing and the stored record survives. This
   is localStorage (`aoi_streak`); another device is a different record. Grace-day
   behavior is item 16 and has to change `advanceStreak` and `displayStreak` together.
6. **Evocability leak detection is substring — decide, then change it.**
   `countEvocabilityHits` uses `.includes()`, so `rain` inside `rainbow` counts as a
   leak of a banned word. The probe's instruction is "do not use the word," so the
   count should be the word itself, not a longer token that contains it. Use a
   word-boundary match. Do not also "fix" the player's match rule or blacklist check
   in the same change: those are gameplay (`respLower.includes` in `+page.svelte`,
   `promptHitsBlacklist`) and a boundary change would rescore live games.
   Morphological leaks (`rain` / `rainfall`) will drop. That is the point of the
   probe, not a second signal to preserve.
7. **The two independent Gemini groups are sequential.** `generateDictionaryHaikus`
   and `generateEvocabilityProbes` each loop three calls that do not depend on each
   other. Parallelize within each group with `Promise.all`, and keep the per-word
   try/catch — a bare `Promise.all` turns one failure into a lost group.
   The two groups do not depend on each other. They are sequential only because
   the function awaits one, then the other. Overlap them. Evaluation stays
   ordered and starts only after both groups settle: one-shot needs zero-shot,
   and `deriveWordDifficulty` reads both maps. This shortens item 9's critical
   path. It does not fix the "doc exists, enrichment missing" skip.
8. **`aiEvaluation` backfill re-fires every page load** — `initGame()` re-reads
   `dailyWords/{date}` on every restore while evaluation is null, then `saveToStorage()`
   writes that null back. Cache "checked, still absent" until the next UTC date
   (or a short TTL), not for the whole browser session. A session-long flag hides
   a Training Log that lands after a late or recovered nightly job. The backfill
   only runs on the restore path; a game started before evaluation existed does
   not pick it up until reload. That is acceptable once the negative cache expires
   at UTC midnight.

## Phase 2 — Operational Hardening (industry-standard gaps)

9. **A partial night never retries.** Timeout is 120s for 10 sequential calls
    (`forceUpdateDailyWords` and `auditDailySessions` are already 300s). Raising the
    ceiling and landing item 7 reduces how often this trips. It is not the fix.
    `generateDailyWords` returns when the doc exists, and the three enrichment steps
    swallow errors, so a timeout after `set()` — or a night where every Gemini call
    fails — leaves words in place and the probes absent until an admin calls
    `forceUpdateDailyWords`. Presence of `aiEvaluation` is not a completion flag:
    evaluation still runs when the two maps are empty, and writes null scores.
    Stamp an explicit marker when all three steps have finished their attempts
    (including honest per-word failures). The next scheduled run should fill
    whatever step lacks that marker, and must not `set()` over words players may
    already be using. Word choice is seed-stable; the haikus are not, and `set()`
    deletes them. Do not re-roll words that are already being played.
10. **No server-side rate limit on `artyGenerateHaiku`.** The client stops on win or
     creep-max. A direct caller never does. `maxInstances: 10` is not a quota. Add a
     per-uid daily counter on the built-in Gemini path (BYOM spends the player's own
     key; still cap it, separately and looser, so a leaked key is not an open proxy).
     Anonymous auth mints a new uid per identity, so the counter alone does not bound
     spend. Item 11 is what stops account rotation. Design them together.
11. **No Firebase App Check.** Callables accept any Firebase Auth token. Nothing
     checks that the call came from this app. Required for item 10 to mean anything
     against anonymous rotation. Evaluate reCAPTCHA v3 (web) and DeviceCheck / App
     Attest (Capacitor). Ship enforcement only after the native shells are confirmed;
     a web-only check locks out the mobile wrapper. Monitor mode first.
12. **Security headers incomplete on Netlify only.** `netlify.toml` has
     `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`,
     `Permissions-Policy`. No CSP, no HSTS. The app does not load Google Fonts.
     Add HSTS. Add CSP as report-only first: Firebase Auth popups plus
     `connect-src` for Firestore and callables are easy to break, and an enforcing
     policy on the primary host is a player-facing outage. `firebase.json` has no
     hosting headers. If the Firebase Hosting URL is still reachable, mirror the
     headers there or stop serving it.
13. **No error tracking.** Function and client errors show up only in
     `firebase functions:log` and the browser console. The nightly job's enrichment
     failures are logged and then swallowed (item 9), so "the function succeeded"
     is not "the day has a Training Log." Reporting has to see those logged
     failures, not only thrown ones. Sentry free tier or GCP Error Reporting.
     Wire it to the swallowed enrichment errors in the same change as item 9,
     or the alert never fires on the bug you care about.

## Phase 3 — Growth & Delight

14. **Dynamic OG card — the token has to leave the hash first.** Discord, X, Slack,
    and iMessage request the URL without the fragment, so `#r=` never reaches Netlify
    or a Cloud Function. Unfurl of today's links is the static image no matter which
    edge runtime you pick. Move the token to a path or query the crawler receives
    (`/r/<token>` or `/?r=`). Keep `#r=` only as a client alias if you still want
    hash-only navigation. The card renderer is then a small server that reads the
    token and returns HTML with that result's `og:image`. That hosting choice
    (Netlify Edge vs a function) is a follow-on pipeline; the URL move is the
    decision this plan was missing. Practice tokens should unfurl as practice.
15. **One-tap "Share to X".** Button next to Copy Text / Copy Link. Use
     `https://twitter.com/intent/tweet` (or `x.com/intent/tweet`) with
     `buildShareText()`. There is no `web-intent://` scheme. Put the link in the
     `url` parameter rather than stuffing it into `text`, and stay inside the post
     length limit. Until item 14 moves the token off the hash, the posted link still
     unfurls the generic card. The button is small; the preview it promises is item 14.
16. **Streak grace day — local only.** One missed day does not reset the streak.
     One token, consumed on the first gap of 2, shown in the streak UI, hooked to
     the existing "come back tomorrow" line. Implement in `advanceStreak` and
     `displayStreak` together (a grace that advances but displays as broken is a
     bug). Storage is `localStorage` key `aoi_streak`, same as the streak itself.
     It does not follow the player across devices, and it is not an account
     feature. Say that in the UI if the copy would imply otherwise. Item 5 lands
     first so a negative gap is not treated as a missed day.
17. **Haiku Wall entrance animation** — a typewriter/line-reveal on the wall's haiku cards
    would extend the CRT "boot sequence as handshake" ritual the rest of the app already
    uses (per `kaaro-design`), rather than the current instant grid render.
18. **Win micro-interaction** — a brief ASCII-art celebratory beat on victory, hooked into
    the existing `sound.ts` system, gated by `prefers-reduced-motion` the same way
    `creep.ts`'s shake/flash already is. Keeps the terminal grammar instead of a generic
    confetti library.

## Phase 4 — Hygiene

19. **Fix the mojibake root cause, not just the symptom** — `docs/future-work.md`,
    `docs/crystallized/FABLE_LOOP_SPRINT.md`, and `functions/test/game-logic.test.js` all
    have genuine UTF-8/codepage corruption (`â€”`, `â†’`, stray BOM bytes) introduced by
    PowerShell here-string authoring on Windows. `NEXT_FIVE_SPRINT.md` already names the
    cause but the fix applied was per-file cleanup — it will keep recurring. Fix: author
    these files via the `Write`/`Edit` tools (UTF-8 safe) rather than PowerShell
    here-strings, and re-clean the three files listed above.
20. **Streak emoji breaks the Register B symbol grammar** — `🔥` is the only full-color
    emoji in the app's in-app UI chrome (`+layout.svelte`, `+page.svelte` game-over CTA);
    everywhere else uses monochrome Unicode symbols that inherit theme color
    (`✦ ★ ☆ ❋`). Replace with a themed symbol/label so color continues to carry the meaning
    (`--warning-color`) rather than the emoji's own fixed palette.

---

## Sequencing notes

- Phase 0 is committed on this branch and is the merge gate. Do not fold it
  into later phases.
- Phase 1 is one PR. It is local, covered by the existing test style, and does not
  need a functions deploy except item 6 (pure logic in `game-logic.js`, deployed
  whenever functions next go out; safe to ship in the same functions deploy as
  Phase 2 if that lands first).
- Phase 2 is not one PR. Split it:
  1. Item 9 (resume incomplete enrichment) plus item 7's parallel groups, and item
     13's alert on the swallowed failures. One functions deploy.
  2. Items 10 and 11 designed together. Counter can ship before App Check
     enforcement; do not describe the counter as a spend cap until enforcement is
     on. App Check stays in monitor mode until Capacitor is verified.
  3. Item 12 alone (Netlify headers, CSP report-only). No functions deploy.
- Phase 3 items are not independent. 15 can ship as a button anytime; the unfurl
  it implies waits on 14's URL move. 16 waits on 5. 17 and 18 are independent.
  Item 14 gets its own pipeline doc once the path-or-query decision is made. The
  open question is the public URL shape, not Edge versus Cloud Function.
- Phase 4 whenever. No user-facing risk.
- Do not bundle four `firebase deploy --only functions` into one ritual. Bundle
  the changes that share a behavior (9+7+13, and 10+11) so a deploy isn't the
  only thing tying them together.
