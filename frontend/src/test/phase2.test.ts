// Review-fixes Phase 2: validation and correctness.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { encodeResult, decodeResult, type ResultPayload } from '$lib/result-url';
import { computeEfficiencyScore } from '$lib/scoring';
import { generateShareCardSVG, type ShareCardData } from '$lib/share-card';
import { creepClasses } from '$lib/creep';
import { shouldBackfillEvaluation } from '$lib/training-log';
import { buildWallEntries } from '$lib/wall';

const good: ResultPayload = { v: 1, d: '2026-12-01', a: 3, t: 60, m: 3, n: 3, s: 36, w: [1, 1, 1], r: 'W' };
const decode = (over: Record<string, unknown>) => decodeResult(encodeResult({ ...good, ...over } as ResultPayload));

describe('2.1 result tokens must be internally consistent', () => {
	it('accepts a consistent payload', () => {
		expect(decodeResult(encodeResult(good))).toEqual(good);
	});

	it.each<[string, Record<string, unknown>]>([
		['word bits shorter than n', { w: [], s: 36 }],
		['bit count differs from m', { w: [1, 0, 0] }],
		['negative n', { n: -5 }],
		['m above n', { m: 99 }],
		['win without all words', { m: 2, w: [1, 1, 0] }],
		['absurd attempts', { a: 1e308 }],
		['fractional tokens', { t: 1.5 }],
		['forged score', { s: 1 }],
		['huge word list', { n: 100000, m: 100000, w: Array(100000).fill(1) }],
	])('rejects %s', (_name, over) => {
		expect(decode(over)).toBeNull();
	});
});

describe('2.2 share card marks practice runs', () => {
	const card: ShareCardData = {
		result: 'WIN', attempts: 3, tokens: 60, matches: '3/3', date: '2026-11-12', userName: 'x',
		targetWords: ['moon'], matchedWords: ['moon'], creepLevel: 0, creepThreshold: 100, responseTrail: [],
	};
	it('stamps PRACTICE only on practice cards', () => {
		expect(generateShareCardSVG({ ...card, practice: true })).toContain('PRACTICE');
		expect(generateShareCardSVG(card)).not.toContain('PRACTICE');
	});
});

describe('2.4 creep cues do not stack', () => {
	it('maps each cue to one class', () => {
		expect(creepClasses('shake')).toEqual({ shake: true, flash: false });
		expect(creepClasses('flash')).toEqual({ shake: false, flash: true });
		expect(creepClasses(null)).toEqual({ shake: false, flash: false });
	});
});

describe('2.5 scoring parity (shared fixtures)', () => {
	const cases = JSON.parse(readFileSync(new URL('../../../shared/scoring-cases.json', import.meta.url), 'utf8'));
	it.each(cases as Array<{ score: number | null } & Parameters<typeof computeEfficiencyScore>[0]>)(
		'attempts $attempts tokens $totalTokens', ({ score, ...input }) => {
			expect(computeEfficiencyScore(input)).toBe(score);
		});
});

describe('2.7 evaluation backfill is checked once per UTC day', () => {
	const now = new Date('2026-12-02T10:00:00Z');
	it('checks when never checked or last checked on an earlier day', () => {
		expect(shouldBackfillEvaluation(null, now)).toBe(true);
		expect(shouldBackfillEvaluation('2026-12-01', now)).toBe(true);
	});
	it('does not re-read again the same day', () => {
		expect(shouldBackfillEvaluation('2026-12-02', now)).toBe(false);
	});
});

describe('2.8 the wall refuses text that is not a haiku', () => {
	const session = (response: string) => ({ displayName: 'x', attemptsData: [{ response, foundWords: ['moon'] }] });
	it.each([
		['a link', 'visit http://spam.example now'],
		['a bare domain', 'free coins at spam.example.com'],
		['an essay', 'moon '.repeat(80)],
		['too many lines', 'a\nb\nc\nd\ne\nf\nmoon'],
	])('drops %s', (_n, text) => {
		expect(buildWallEntries([session(text)])).toEqual([]);
	});
	it('keeps an ordinary haiku', () => {
		expect(buildWallEntries([session('Pale moon on the hill,\nreeds bow to the passing dark,\nan owl keeps the hour.')])).toHaveLength(1);
	});
});
