---
published: false
title: "Pipeline — Review Fixes, Hardening & Docs Garden"
tags:
  - pipeline
  - tdd
  - security
  - audit
  - docs
description: "Phase plan, TDD-first, that closes the 2026-11-16 code review of kaaro/grok-goes-burr (audit bypasses, pre-game answer leak, date stamping, validation gaps), folds in the open Hardening & Delight items, and ends with a docs garden that restructures and lints every markdown file for developer experience."
date: 2026-11-16
layer: L1-Instance
maturity: EVERGREEN
para: Pipeline
status: open
---

# Pipeline — Review Fixes, Hardening & Docs Garden

**Branch:** cut `kaaro/review-fixes` off `kaaro/grok-goes-burr` (one branch, one PR per phase if the diff gets large).
**Sources:** the 2026-11-16 `/code-review high main...kaaro/grok-goes-burr` (10 findings, cited as R1–R10 below) and `docs/projects/HARDENING_AND_DELIGHT.md` (items cited as H#). This doc supersedes that plan's sequencing; it does not delete it. Phase 0 of that plan is already done.

**Why this order:** the branch exists to make scores trustworthy. R1, R2 and R5 mean the audit can be bypassed or never run, so nothing else matters until they are closed. Everything after that is ordered by blast radius: a secret leaked to every player, then bad input, then operations, then delight, then docs.

---

## TDD discipline (applies to every phase)

1. **Red first, committed separately.** Each item starts with a commit `test: <item> (red)` containing only failing tests. Run it, confirm it fails *for the stated reason*, then fix. If a test passes before the fix, the test is wrong.
2. **Pure logic goes in `lib/` (frontend) or `functions/game-logic.js`; tests go in `src/test/` or `functions/test/`.** Vitest for the frontend (node env, no mocks for pure functions), `node:test` for functions. Svelte files only wire pure functions to UI.
3. **Regression test per review finding.** Each R# gets at least one test that reproduces the exact failure scenario from the review, so the finding cannot return.
4. **Gate every phase with all three:** `cd functions && npm test`, `cd frontend && npm run check` (svelte-check, 0 errors) and `npm test`. Baseline to beat: 83 functions tests, 180 frontend tests. Record the new counts in the phase's close-out note.
5. **Rules get tests too.** Firestore rule changes are tested with the emulator (`@firebase/rules-unit-testing`) where Phase 0 needs them. If the emulator is not available, say so in the PR; do not claim the rule is verified.
6. **Deploy gates are separate from code gates.** A phase is "code complete" at green tests. It is "live" only after the named deploy command. Say which state each phase is in.
7. **Author files with Write/Edit, never PowerShell here-strings.** That is the root cause of the BOM and mojibake (R4). Phase 5 adds a test that enforces it.
8. **Commits:** small, one item each, conventional prefixes (`test:`, `fix:`, `feat:`, `docs:`), ending with the attribution line the session specifies.
9. **Decisions go in the Area doc, surprises become STUB seeds** (per `CLAUDE.md`).

---

## Progress (2026-12-03, branch `kaaro/review-fixes`, backend deployed)

| Item | State | Evidence |
|---|---|---|
| 0.1 audit skip | code complete | `13ebfd1` |
| 0.2 leaderboard filter | **re-scoped** | see decision below |
| 0.3 server attempt log | code complete; `index.js` wiring has no automated test | `ccc94a2`, `9b415c2` |
| 0.4 sealed sessions (rules) | code complete, emulator-verified | `d695cdb`, 21/21 rules tests |
| 0.5, 0.6 game date | code complete; checked in a faked-Firebase UI run | `resolveAttemptDay`, `auditSweepDates`, `lib/game-date.ts` |
| 1 answer leak | code complete | `c375c1d` |
| UI review A–E, register tokens | fixed, checked in a faked-Firebase UI run | `380df38` and follow-ups |
| 2 validation (2.1–2.9) | code complete | `phase2.test.ts` |
| 3A nightly resilience | code complete | `502506c`, `functions/nightly.js` |
| 5 docs garden | done | `scripts/docs-lint.mjs`, [close-out](../crystallized/REVIEW_FIXES_SPRINT.md) |
| deploy | rules, indexes and six functions live on Node 22 | 2026-12-03; frontend waits for the merge |
| 3B spend control | blocked on a daily limit and App Check registration | |
| 3C headers, 4 delight | not started | |

**Found at deploy:** Node 20 was decommissioned (moved to 22). The attempt log voided wins on partial data before any cutover (fixed: ignored until `SERVER_LOG_START_DATE`). `generateDailyWords` holds a rejected Gemini key (open).

**Remaining order:** fix the nightly key, merge the PR, 3B, 3C, 4. Open items are tracked in the [wishlist](../future-work.md).

**Garden deviations from the Phase 5 plan:** encoding was repaired by reversing the transcoding, not retyped; the `EVERGREEN` age rule was not built; archives were regrouped but not merged; most older Areas and Resources got frontmatter without re-verification.

Latest: functions 127/127, frontend 233/233, svelte-check 0 errors, rules 22/22 (at Phase 1). Rules suite: 21/21 (`npm run test:rules`; run against emulator jar 1.20.2 directly because firebase-tools 14.25.0 failed to download its pinned 1.19.8; not wired into CI). 

**Decision — 0.5.** A live game sends `liveDate` (today or yesterday) so a game crossing midnight keeps its words; `gameDate` still means practice. The audit sweeps two days instead of filtering on `auditedAt`, which clean docs never receive.

**UI review findings (all fixed):** unreadable difficulty badges on found words; "MIC MIC" label; three stars at 0 tok/att after a rejected prompt; the wall link after a cross-midnight finish opens the new day; phone top bar wraps.

**Decision — tokens.** Register B stays. Borrowed from kaaroTaken: named ink/ground tokens for filled chips and badges, AA contrast enforced by test, one focus colour, 44px touch targets.

**Decision — 1.** Probes live in `dailyReveals/{date}`; `getTrainingLog` serves them. Today and yesterday need the caller's completed session; older days are open. Practice on yesterday therefore gets no Training Log. Docs written before the deploy still expose probes on `dailyWords`.

**Decision — 2.8.** Players cannot read the server log, so the wall filters shape and links only. It is not moderation.

**Decision — 3A.** `generateDailyWords` now runs at 00:00, 01:00 and 02:00 UTC; later runs only finish pending steps.

**Decision — 0.2 re-scoped.** Filtering on `status == 'completed'` adds little because the client writes that field, and it would hide legacy docs with no `status`. Filter instead on a server-written verified flag, after 0.3 is deployed.

**Switch:** `SERVER_LOG_START_DATE` (functions env) makes the server log mandatory from that date. Leave unset until after the functions deploy. A lost log write after that date can void a legitimate win.

## Phase 0 — Audit integrity (merge gate)

Goal: a forged or late session cannot sit on the leaderboard unaudited, and a player cannot undo a correction.

| # | Item | Source | Red test |
|---|---|---|---|
| 0.1 | `auditSession` must not skip unfinished or evidence-free victories. A doc with `result:'victory'`/`isWin` and `status:'in_progress'` or no `attemptsData` is corrected to a non-ranked state (`result` void, `efficiencyScore` null, reason recorded). | R1 | session with `result:'victory'`, `status:'in_progress'` returns a correction; same with `attemptsData` missing |
| 0.2 | Leaderboard and wall queries only read audited-or-completed sessions. Decide the filter (`status == 'completed'`) and add the index. | R1 | query-builder unit test; rules/emulator test if feasible |
| 0.3 | **Server-recorded attempt log.** `artyGenerateHaiku` writes a per-session server record (attempt index, token usage from `usageMetadata`, matched target words computed server-side, timestamp) that the client cannot write. The audit compares `attemptsData` to it, not to itself. | R2 | forged `attemptsData` with `totalTokens:5` vs a server log of 400 tokens is corrected; attempt present client-side but absent server-side is dropped |
| 0.4 | **Rules: finished sessions are write-once for scored fields.** Owner may not change `result`, `efficiencyScore`, `attemptsData`, `matchedWords`, `scoreAudited`, `auditedAt` after `status:'completed'`. Only the function (admin SDK) writes audit fields. | R2 | emulator: owner update of `efficiencyScore` after completion is denied |
| 0.5 | **Session date = game date, not page-load date.** Stamp `gameDate` from `gameState.currentDate` fixed at game start, and sweep both yesterday and any session with `auditedAt == null` from the last 2 days so late finishers are audited. | R5, H3 | pure `sweepDates(now)` test; audit of a session finished at 00:40 with prior-day `gameDate` |
| 0.6 | Replace the stale module-level `today` in `+page.svelte`/`+layout.svelte` with a reactive "game date" that the streak and "Day N" CTA read. | R5 | `advanceStreak` called with game date, not wall-clock, across a midnight fixture |

**Open design question (decide before 0.3):** how much to log server-side. Minimum is tokens + server-computed matches per attempt, which closes the forged-score hole without storing haikus. Storing the haiku text as well also fixes R7 (wall) for free, at a Firestore cost. Recommendation: store it, capped in length, in a server-only collection.

**Deploy:** `firebase deploy --only firestore` (rules + indexes), then `--only functions`. Order matters: functions first would write a collection the old rules block; deploy rules first.

**Exit:** all red tests green, R1/R2/R5 regression tests present, counts recorded.

---

## Phase 1 — Stop leaking the answer

Goal: nothing in the pre-game client state or storage solves the puzzle (R6).

| # | Item | Red test |
|---|---|---|
| 1.1 | Split `aiEvaluation` into a pre-game-safe part (difficulty label, scores) and a reveal part (`oneShot.prompt`, probe haikus). Pure `splitAiEvaluation()`. | splitter output never contains `prompt` in the public half |
| 1.2 | Move the reveal part out of `dailyWords/{date}` into a doc the client fetches **only after game over** (callable `getTrainingLog` that checks the caller has a completed session for that date, or a rules-gated subcollection). | callable rejects a caller with no completed session; accepts one with it |
| 1.3 | Client stops persisting the reveal part to `localStorage` (`aoi_game_*`). Training Log fetches on demand. | storage serializer test: saved state has no `prompt` |
| 1.4 | Backfill: the nightly job and `forceUpdateDailyWords` write the new shape; old docs are readable by the old client until hosting deploys. Migration is a dual-read for one release. | `buildTrainingLog` accepts both shapes |

Note: the 1.2 gate stops casual devtools reading, not a determined player who completes a throwaway session first. State that limit in the Area doc rather than overclaiming.

**Deploy:** functions + rules first, then hosting (hosting last so the new client never calls a missing callable).

---

## Phase 2 — Validation & correctness (one PR, local, no functions deploy except 2.6)

| # | Item | Source | Red test |
|---|---|---|---|
| 2.1 | `isValidPayload` checks consistency and bounds: `w.length === n`, `n` in 1..10, popcount(`w`) === `m`, `r==='W'` iff `m===n`, `a`/`t` finite non-negative integers within sane caps, `s` equals recomputed `computeEfficiencyScore`. Cap token length before decode. | R6(result-url), H4 | `w` of 1e6 entries, `n:-5`, `m:99`, `a:1e308` all rejected |
| 2.2 | Share card stamps the game date and shows a PRACTICE marker. | H3 | `buildCardData` with practice + past date |
| 2.3 | `advanceStreak` ignores negative gaps (no write). | H5 | stale-tab fixture keeps record |
| 2.4 | `creep-flash` only on the flash cue, shake only on shake. Pure `creepClasses(anim)`. | R10 | `'shake'` yields no flash class |
| 2.5 | **Scoring parity.** One shared fixture file (`shared/scoring-cases.json`) read by both the vitest suite (`scoring.ts`) and the `node:test` suite (`game-logic.js`). A formula change in one fails the other. | R10 | deliberately perturb one copy, see red |
| 2.6 | Evocability uses word-boundary matching only for the probe count (gameplay matching untouched). | H6 | `rain` in `rainbow` not counted |
| 2.7 | `aiEvaluation` backfill negative-caches until UTC midnight. | H8 | cache-expiry fixture |
| 2.8 | Haiku Wall: show only haikus from audited, completed sessions, taken from the server record if Phase 0.3 stored it; otherwise cap length and strip URLs. | R7 | wall selector drops a session with a URL-bearing "haiku" |
| 2.9 | Untrack `.claude/settings.local.json` (`git rm --cached`), add it to `.gitignore`. Rotate nothing; it holds allow-list entries, not secrets. | R9 | n/a (config); verify with `git ls-files .claude` |

---

## Phase 3 — Operational hardening

Split into three deploys, as in the earlier plan.

**3A. Nightly resilience (one functions deploy):**
- H9: completion marker on `dailyWords` (e.g. `enrichment: { dictionary, evocability, evaluation }` with per-step status). The scheduled run fills any missing step and never `set()`s over a doc players may be using. Red test: a doc with words and no marker is resumed, words untouched.
- H7: `Promise.all` inside each independent group, per-word try/catch kept; evaluation waits for both. Red test with injected stub providers that count ordering.
- R3: raise `generateDailyWords` timeout to 300s to match the force-update function. Red test is the timing/ordering one above; the timeout itself is config.
- H13: error reporting on the swallowed enrichment failures (GCP Error Reporting is the cheapest start). Red test: a failing step calls the reporter and records `failed` in the marker.

**3B. Spend control (designed together):** H10 per-uid daily counter on the built-in Gemini path (separate, looser cap for BYOM), H11 App Check in monitor mode first. Do not call the counter a spend cap until enforcement is on and Capacitor is verified.

**3C. Headers:** H12 HSTS plus CSP in report-only on Netlify; mirror to `firebase.json` or stop serving the Firebase hosting URL. No functions deploy.

---

## Phase 4 — Growth & delight (optional, independent, can slip)

H14 move the result token to a path/query so crawlers see it (own pipeline doc once the URL shape is chosen), H15 share to X, H16 streak grace day (after 2.3), H17 haiku wall entrance animation, H18 win micro-interaction (gated by `prefers-reduced-motion`), H20 replace the 🔥 emoji. Each keeps the red-test-first rule where there is pure logic (grace-day state machine, share URL builder); pure visual items are verified with `/run` and a screenshot instead, and the PR says so.

---

## Phase 5 — Garden: restructure, update and lint all markdown

Goal: a new contributor (or agent) finds the right doc in under a minute, nothing in the docs is silently wrong, and drift is caught by a test instead of a gardening session.

Scope: all 108 tracked `.md` files (root: `README.md`, `CLAUDE.md`, `CHANGELOG.md`, `SECURITY.md`; `docs/` with ~50 in `archives/`, 22 in `areas/`, 16 in `resources/`, 8 in `projects/`, 4 in `crystallized/`; plus any under `frontend/`, `functions/`, `android/`, `ios/`, `scripts/` found in the inventory).

**Step 5.1 — Docs lint, written first (the TDD part).** A small script `scripts/docs-lint.js` with `node:test` coverage that fails on:
- missing or malformed frontmatter (required keys from `CLAUDE.md`), including a BOM before `---`;
- mojibake sequences (`â€`, `Ã`, `ï»¿`);
- broken relative links and links to files that no longer exist;
- a doc under `docs/` that is not listed in `docs/README.md` (index drift);
- a `maturity: EVERGREEN` doc whose `date` is older than a threshold without a `reviewed:` field.
Run it red against today's tree, record the count of violations, and burn that number to zero in the next steps. Wire it into `.github/workflows/web.yml` so the garden stays tended.

**Step 5.2 — Inventory.** One table (kept in this doc's close-out) of every `.md`: current path, live/stale/duplicate, action (keep, update, move, merge, delete), reason.

**Step 5.3 — Fix the known mojibake and BOMs.** `docs/future-work.md`, `docs/crystallized/FABLE_LOOP_SPRINT.md`, `functions/test/game-logic.test.js`. Re-author via Write/Edit, do not regex-patch the bytes.

**Step 5.4 — Collapse `docs/archives/` (~50 files).** These are launch, deployment, release, analytics and share-card status notes from before the SvelteKit move. Proposed:
- group with `git mv` (history preserved) into `archives/{deployment,launch,release,security,analytics,share-card,ui}/`;
- add `archives/INDEX.md` with one line per file and its date;
- merge near-duplicates (`DEPLOYMENT_*` x8, `RELEASE_*` x6, `SECURITY_SIGNALS_*`) only where nothing unique is lost; otherwise leave. Deleting is the user's call (git history keeps them), so the default is move, not delete.

**Step 5.5 — Reconcile stale Areas and Resources.** Update or mark stale, with a pointer to the live source of truth:
- `areas/DAILY_WORDS_SYSTEM.md` (still the old 4-category browser generator) — rewrite from `generateWordsForDate`; the "How `dailyWords` actually runs" section in `HARDENING_AND_DELIGHT.md` is the starting text.
- `areas/SECURITY_FLOW.md`, `areas/FIREBASE_FUNCTIONS_ARCHITECTURE.md` — refresh for the audit sweep, server attempt log (Phase 0), reveal split (Phase 1), App Check state (Phase 3).
- `data-model.md` — add the new collections/fields from Phases 0, 1 and 3A.
- `resources/AGENTS.md`, `resources/SETUP.md`, `resources/DEPLOY_INSTRUCTIONS.md` — verify commands against `package.json` and `firebase.json`.
- Root `README.md`: quick start, scripts, doc map. `CHANGELOG.md`: add the branch's user-visible changes.
- `CLAUDE.md`: update "Pending Work" (the two listed items are done), the Gemini section if the model changes, and the new test and lint commands.

**Step 5.6 — Navigation for developers.**
- `docs/README.md` becomes the single index, grouped by task ("I want to deploy", "I want to change scoring", "something broke"), not by PARA folder alone.
- Each Area README states owner files in the code (`functions/game-logic.js`, `frontend/src/lib/...`) so a reader goes doc → code in one hop.
- Add a short `docs/CONTRIBUTING.md` (or fold into root README): TDD rules above, test commands, deploy order, doc rules.

**Step 5.7 — Close the loop (per `CLAUDE.md` PKM rules).**
- Write `docs/crystallized/REVIEW_FIXES_SPRINT.md` (what was built, decisions, what was learned, what is reusable). Update this pipeline's `status: closed`.
- Update the parent Area docs, then the memory index (`MEMORY.md`) so it no longer says "No build step" and lists this sprint.
- Move untracked `viz-dailywords-pipeline.html` to `docs/resources/` (or delete) after confirming it is wanted.
- Run `docs-lint` green, then the full test gates once more.

**Exit:** `docs-lint` reports 0 violations and runs in CI; every doc under `docs/` is reachable from `docs/README.md`; no stale doc is presented as authoritative.

---

## Sequencing & gates

```
Phase 0 (merge gate) -> Phase 1 -> Phase 2 -> Phase 3A -> 3B -> 3C -> Phase 4 (optional) -> Phase 5 (always last)
```

- Phase 0 blocks any merge of this branch to `main`. Phases 1 and 2 are strongly recommended before merge. 3 and 4 can follow.
- Phase 5 is last but 5.1 (the lint) can be started earlier since it is independent; do not start the moves (5.4) until the code phases stop touching docs.
- Deploy order across the plan: **rules, then functions, then hosting.** Never bundle unrelated functions changes into one deploy (see 3A/3B/3C).
- Nothing here is merged or deployed without the user saying so.

## Risks

- **0.3 changes a hot path** (`artyGenerateHaiku` writes on every attempt). Mitigate with a single batched write per attempt and an emulator test; watch function latency after deploy.
- **0.4 can lock out legitimate writes** if the client updates a scored field late (e.g. cheat flag). Audit every client write to `sessions` before tightening the rule.
- **1.2 breaks old clients** that read `aiEvaluation` from `dailyWords` — hence the one-release dual-read.
- **Phase 5 moves break links** in external places (README badges, share text, notes in eBrain). The lint's link check catches repo-internal ones only; grep eBrain for moved paths before step 5.4.

## Out of scope

The BYOM gateway branch (`claude/art-intent-byom-integration-gcd86q`), kaaroViewer integration, the community gallery branch, and the iOS/Android release work. Each gets its own pipeline.
