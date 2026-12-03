// Phase 0.5/0.6, review R5 - a game belongs to the day its words came from,
// not to the wall clock at the moment something is saved or shown.
import { describe, it, expect } from 'vitest';
import { utcDateKey, gameDay, attemptDayParams } from '$lib/game-date';

const justAfterMidnight = new Date('2026-12-02T00:40:00Z');

describe('utcDateKey', () => {
	it('formats the UTC calendar day', () => {
		expect(utcDateKey(new Date('2026-12-01T23:59:59Z'))).toBe('2026-12-01');
		expect(utcDateKey(justAfterMidnight)).toBe('2026-12-02');
	});
});

describe('gameDay', () => {
	it('keeps the game date when the tab crosses midnight', () => {
		expect(gameDay('2026-12-01', justAfterMidnight)).toBe('2026-12-01');
	});

	it('falls back to the current UTC day before words are loaded', () => {
		expect(gameDay(null, justAfterMidnight)).toBe('2026-12-02');
	});
});

describe('attemptDayParams', () => {
	it('live games send liveDate so the server keeps using the same words', () => {
		expect(attemptDayParams(false, '2026-12-01')).toEqual({ liveDate: '2026-12-01' });
	});

	it('practice games send gameDate (unranked, unlogged)', () => {
		expect(attemptDayParams(true, '2026-11-02')).toEqual({ gameDate: '2026-11-02' });
	});

	it('sends nothing when no date is known', () => {
		expect(attemptDayParams(false, null)).toEqual({});
		expect(attemptDayParams(true, null)).toEqual({});
	});
});
