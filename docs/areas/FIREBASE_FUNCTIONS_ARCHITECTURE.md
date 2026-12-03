---
published: false
title: "Cloud Functions"
tags: [area, functions]
description: "The six Cloud Functions, what triggers each and what it touches."
date: 2026-12-03
layer: L2-System
maturity: BUDDING
para: Area
---

# Cloud Functions

Node 22, ES modules, `us-central1`, Firestore database `alpha`. Pure logic lives in `game-logic.js` and `nightly.js`; `index.js` is wiring.

| Function | Trigger | Does |
|---|---|---|
| `artyGenerateHaiku` | callable | Builds the prompt server-side, calls the provider, logs the attempt. Accepts `liveDate` (today or yesterday) or `gameDate` (practice). |
| `getTrainingLog` | callable | Returns a day's probes once the caller may see them. |
| `saveUserSettings` | callable | Encrypts and stores BYOM settings. |
| `generateDailyWords` | 00:00, 01:00, 02:00 UTC | Creates the day, then finishes pending enrichment. |
| `auditDailySessions` | 00:30 UTC | Recomputes the last two days of sessions. |
| `forceUpdateDailyWords` | callable, admin | Rebuilds a day. |

The client never sends a system prompt or words.

## Test and deploy

`npm test` (pure logic), `npm run test:rules` (emulator), `firebase deploy --only functions`.
