---
published: false
title: "Security and Score Integrity"
tags: [area, security]
description: "What the server trusts, what it verifies, and the limits that remain."
date: 2026-12-03
layer: L2-System
maturity: BUDDING
para: Area
---

# Security and Score Integrity

## Prompt path

1. Client screens the prompt (`frontend/src/lib/prompt-purify.ts`) and rejects blacklist or target words.
2. `artyGenerateHaiku` checks auth and length, loads the day's words itself, and builds the system prompt.
3. The server appends the attempt to `sessionAttempts/{sessionId}`, which clients cannot read or write.

## Scores

- Sessions are written by the client.
- Firestore rules seal a session once completed or audited; clients cannot set audit fields.
- `auditDailySessions` (00:30 UTC, last two days) recomputes results and, from `SERVER_LOG_START_DATE`, requires the server log.

## Secrets

- BYOM keys: AES-256-GCM in `userSettings/{uid}` (`functions/crypto.js`).
- Probe prompts: `dailyReveals`, served by `getTrainingLog` after game over.

## Known limits

- The audit is nightly, so a forged score can show until then.
- A player who finishes a throwaway session can fetch the day's probes.
- The haiku wall filters length, lines and links. It is not moderation.
- No per-player rate limit and no App Check yet. See [the wishlist](../future-work.md).
