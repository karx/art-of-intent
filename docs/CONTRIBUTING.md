---
published: false
title: "Contributing"
tags: [skill, tdd]
description: "How to change this repo: tests first, deploy order and doc rules."
date: 2026-12-03
layer: L2-System
maturity: BUDDING
para: SkillSurface
---

# Contributing

## Tests first

1. Write the failing test and run it. Confirm it fails for the reason you expect.
2. Commit it as `test: … (red)`.
3. Fix, run everything, commit.

Pure logic goes in `frontend/src/lib/` or `functions/*.js`; Svelte files and `index.js` only wire it. Only commit a fix after the whole suite passes.

## Gates

| Check | Command |
|---|---|
| Functions | `cd functions && npm test` |
| Firestore rules | `cd functions && npm run test:rules` |
| Frontend | `cd frontend && npm run check && npm test` |
| Docs | `node --test scripts/docs-lint.test.mjs && node scripts/docs-lint.mjs` |

## Deploy order

Rules, then functions, then the frontend. A merge to `main` publishes the frontend.

## Docs

Every doc under `docs/` needs frontmatter and a line in [the index](README.md). Write why, not what the code already says. Author with an editor that writes UTF-8; PowerShell here-strings have corrupted files here before.

## UI

Register B tokens live in `frontend/static/dos-theme.css`. Contrast is tested in `frontend/src/test/theme.test.ts`.
