---
published: false
title: "Review Fixes Sprint"
tags: [crystallized, tdd]
description: "What the review-fixes branch built through Phase 3A and the docs garden, and what it taught."
date: 2026-12-03
layer: L1-Instance
maturity: BUDDING
para: Crystallized
---

# Crystallized: Review Fixes

Branch `kaaro/review-fixes`. Plan: [pipeline](../projects/REVIEW_FIXES_AND_GARDEN.md). Phases 0, 1, 2, 3A and 5 are closed in code; 3B, 3C and 4 remain. Nothing was deployed when this was written.

## Built

- Audit can no longer be skipped, checks a server attempt log, and finished sessions are sealed.
- Games keep their own date across midnight.
- Probe prompts are served only after game over.
- Result links validated, wall filtered, nightly job resumable.
- Five UI findings fixed; contrast now tested.
- Docs lint, regrouped archives, repaired encoding.

## Learned

- A filter on a client-written field adds little. Verify against something the client cannot write.
- Screenshots caught what a source-matching test passed: a CSS override that lost the cascade.
- Chain commits on the test command's exit status. One commit went in with a failing test.
- A faked Firebase layer gives full UI flows without touching production.
- Node's `windows-1252` decoder acts like latin1; encoding repair needs an explicit table.

## Reusable

- `lintDocs` (`scripts/docs-lint.mjs`): pure, takes a map of files.
- `runEnrichment` (`functions/nightly.js`): resumable steps with markers.
- Allowlist split for public and private halves of a document.
