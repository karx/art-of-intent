/**
 * Docs lint rules. Run: node --test scripts/docs-lint.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintDocs } from './docs-lint.mjs';

const FM = `---
published: false
title: "T"
tags: []
description: "d"
date: 2026-12-03
layer: L2-System
maturity: SEED
para: Area
---
`;
const index = (links) => FM + links.map((l) => `- [x](${l})`).join('\n');
const run = (files) => lintDocs(new Map(Object.entries(files))).map((p) => `${p.file}: ${p.rule}`);

describe('lintDocs', () => {
    it('accepts a well-formed tree', () => {
        assert.deepEqual(run({
            'docs/README.md': index(['areas/A.md', 'archives/INDEX.md']),
            'docs/areas/A.md': FM + '[up](../README.md)',
            'docs/archives/INDEX.md': index(['old/B.md']),
            'docs/archives/old/B.md': FM,
        }), []);
    });

    it('requires frontmatter with every key under docs/', () => {
        const out = run({
            'docs/README.md': index(['A.md', 'B.md']),
            'docs/A.md': '# no frontmatter',
            'docs/B.md': FM.replace('maturity: SEED\n', ''),
            'README.md': '# root files need none',
        });
        assert.deepEqual(out, ['docs/A.md: frontmatter', 'docs/B.md: frontmatter']);
    });

    it('flags a BOM and mojibake, but not examples quoted in code', () => {
        const out = run({
            'a.md': '﻿# x',
            'b.md': 'broken â€” dash',
            'c.md': 'the sequence `â€` is bad',
        });
        assert.deepEqual(out, ['a.md: bom', 'b.md: mojibake']);
    });

    it('flags broken relative links only', () => {
        const out = run({ 'a.md': '[ok](https://x.y) [anchor](#h) [bad](./nope.md) `[code](./x.md)`' });
        assert.deepEqual(out, ['a.md: link']);
    });

    it('flags a doc missing from its index', () => {
        const out = run({
            'docs/README.md': index([]),
            'docs/areas/A.md': FM,
            'docs/archives/INDEX.md': index([]),
            'docs/archives/old/B.md': FM,
        });
        assert.deepEqual(out.sort(), [
            'docs/archives/INDEX.md: unindexed',
            'docs/archives/old/B.md: unindexed',
            'docs/areas/A.md: unindexed',
        ]);
    });
});
