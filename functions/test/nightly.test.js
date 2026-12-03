/**
 * Phase 3A - a partial nightly run resumes; independent calls run together.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pendingSteps, mapWords, runEnrichment } from '../nightly.js';

describe('pendingSteps', () => {
    it('lists everything for a fresh doc', () => {
        assert.deepEqual(pendingSteps({}), ['dictionary', 'evocability', 'evaluation']);
    });

    it('lists steps whose marker is not done', () => {
        const doc = { enrichment: { dictionary: 'done', evocability: 'failed' } };
        assert.deepEqual(pendingSteps(doc), ['evocability', 'evaluation']);
    });

    it('infers completion for docs written before markers existed', () => {
        assert.deepEqual(pendingSteps({ dictionaryHaikus: {}, evocability: {}, aiEvaluation: {} }), []);
    });
});

describe('mapWords', () => {
    it('runs words concurrently and keeps the survivors when one fails', async () => {
        let active = 0;
        let peak = 0;
        const errors = [];
        const out = await mapWords(['a', 'b', 'c'], async (word) => {
            peak = Math.max(peak, ++active);
            await new Promise((r) => setImmediate(r));
            active--;
            if (word === 'b') throw new Error('boom');
            return word.toUpperCase();
        }, (word, err) => errors.push([word, err.message]));
        assert.equal(peak, 3);
        assert.deepEqual(out, { a: 'A', c: 'C' });
        assert.deepEqual(errors, [['b', 'boom']]);
    });
});

describe('runEnrichment', () => {
    function harness(over = {}) {
        const events = [];
        const marks = {};
        const reports = [];
        const step = (name, result) => async (inputs) => {
            events.push(`start:${name}`);
            await new Promise((r) => setImmediate(r));
            events.push(`end:${name}`);
            if (result instanceof Error) throw result;
            return name === 'evaluation' ? inputs : result;
        };
        const runners = {
            dictionary: step('dictionary', { moon: 1 }),
            evocability: step('evocability', { moon: 2 }),
            evaluation: step('evaluation', true),
            ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, step(k, v)])),
        };
        return {
            events, marks, reports, runners,
            mark: async (name, status) => { marks[name] = status; },
            report: (name, err) => reports.push([name, err.message]),
        };
    }

    it('overlaps the two independent groups and starts evaluation after both', async () => {
        const h = harness();
        await runEnrichment({ doc: {}, ...h });
        assert.deepEqual(h.events.slice(0, 2), ['start:dictionary', 'start:evocability']);
        assert.ok(h.events.indexOf('start:evaluation') > h.events.indexOf('end:evocability'));
        assert.deepEqual(h.marks, { dictionary: 'done', evocability: 'done', evaluation: 'done' });
        assert.deepEqual(h.reports, []);
    });

    it('marks and reports a failed step, including a group that produced nothing', async () => {
        const h = harness({ dictionary: {}, evaluation: new Error('quota') });
        await runEnrichment({ doc: {}, ...h });
        assert.deepEqual(h.marks, { dictionary: 'failed', evocability: 'done', evaluation: 'failed' });
        assert.deepEqual(h.reports.map((r) => r[0]), ['dictionary', 'evaluation']);
    });

    it('on resume runs only what is pending and reuses stored inputs', async () => {
        const h = harness();
        let seen;
        h.runners.evaluation = async (inputs) => { seen = inputs; return true; };
        const doc = { dictionaryHaikus: { moon: 'stored' }, enrichment: { dictionary: 'done' } };
        await runEnrichment({ doc, ...h });
        assert.ok(!h.events.includes('start:dictionary'));
        assert.deepEqual(seen, { dictionaryHaikus: { moon: 'stored' }, evocability: { moon: 2 } });
    });
});
