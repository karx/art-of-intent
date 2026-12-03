/**
 * Deploy configuration: Node.js 20 was decommissioned on 2026-10-30.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const json = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

describe('functions runtime', () => {
    const engine = json('../package.json').engines.node;
    const runtime = json('../../firebase.json').functions.runtime;

    it('is a deployable Node.js version', () => {
        assert.ok(Number(engine) >= 22, `engines.node is ${engine}`);
    });

    it('agrees between firebase.json and package.json', () => {
        assert.equal(runtime, `nodejs${engine}`);
    });
});
