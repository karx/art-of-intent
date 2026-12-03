// Phase 1 - the client never keeps the probe prompts alongside a game in progress.
import { describe, it, expect } from 'vitest';
import { publicEvaluation, mergeReveal, buildTrainingLog, type AIEvaluation } from '$lib/training-log';

const full: AIEvaluation = {
	model: 'm',
	wordDifficulty: { moon: { difficulty: 'low', matchedZeroShot: true, matchedOneShot: true } },
	summary: { zeroShotScore: 1, oneShotScore: 1 },
	zeroShot: { prompt: 'SECRET-0', response: 'r0', wordsMatched: ['moon'] },
	oneShot: { prompt: 'SECRET-1', response: 'r1', wordsMatched: ['moon'] },
};
const stats = { date: '2026-12-01', humanAttempts: 2, humanTokens: 60, targetWords: ['moon'] };

describe('publicEvaluation', () => {
	it('strips probes from a legacy full document before it is stored', () => {
		expect(JSON.stringify(publicEvaluation(full))).not.toContain('SECRET');
	});

	it('passes null through', () => {
		expect(publicEvaluation(null)).toBeNull();
	});
});

describe('mergeReveal', () => {
	it('rebuilds the Training Log once the reveal arrives', () => {
		const pub = publicEvaluation(full);
		expect(buildTrainingLog({ ...stats, aiEvaluation: pub })).toBeNull();
		const merged = mergeReveal(pub, { zeroShot: full.zeroShot, oneShot: full.oneShot });
		expect(buildTrainingLog({ ...stats, aiEvaluation: merged })?.steps[1].prompt).toBe('SECRET-1');
	});

	it('is just the public part without a reveal', () => {
		const pub = publicEvaluation(full);
		expect(mergeReveal(pub, null)).toEqual(pub);
	});
});
