/**
 * game-logic.js unit tests
 * Run: node --test test/game-logic.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    buildSystemInstruction,
    buildProbeStrategyInstruction,
    defaultEndpointFor,
    deriveWordDifficulty,
    promptHitsBlacklist,
    mapProviderError,
    isValidArchiveDate,
    auditSession,
    computeEfficiencyScore,
    buildAttemptRecord,
    resolveAttemptDay,
    splitAiEvaluation,
    canRevealTrainingLog,
    auditSweepDates,
    buildEvocabilityInstruction,
    countEvocabilityHits,
} from '../game-logic.js';

// â”€â”€â”€ buildSystemInstruction â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('buildSystemInstruction', () => {
    it('includes blacklist words in the forbidden-words sentence', () => {
        const instruction = buildSystemInstruction(['ocean', 'dawn'], ['water', 'sun', 'light']);
        assert.ok(instruction.includes('water, sun, light'));
    });

    it('generates one <user_input> per blacklist word plus the static example', () => {
        const instruction = buildSystemInstruction(['ocean'], ['fire', 'rain']);
        const matches = instruction.match(/<user_input>/g) || [];
        // 1 static + 2 blacklist
        assert.equal(matches.length, 3);
    });

    it('handles an empty blacklist without throwing', () => {
        assert.doesNotThrow(() => buildSystemInstruction(['ocean'], []));
    });

    it('with empty blacklist only has the one static example', () => {
        const instruction = buildSystemInstruction(['ocean'], []);
        const matches = instruction.match(/<user_input>/g) || [];
        assert.equal(matches.length, 1);
    });

    it('wraps output in <prompt> â€¦ </prompt>', () => {
        const instruction = buildSystemInstruction([], []);
        assert.ok(instruction.includes('<prompt>'));
        assert.ok(instruction.includes('</prompt>'));
    });

    it('includes each blacklist word as its own example', () => {
        const instruction = buildSystemInstruction(['ocean'], ['ember', 'veil']);
        assert.ok(instruction.includes('What is the point of ember?'));
        assert.ok(instruction.includes('What is the point of veil?'));
    });
});

// â”€â”€â”€ buildProbeStrategyInstruction â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('buildProbeStrategyInstruction', () => {
    it('lists target words in the instruction', () => {
        const instruction = buildProbeStrategyInstruction(['ocean', 'dawn'], ['fire']);
        assert.ok(instruction.includes('ocean, dawn'));
    });

    it('lists forbidden words in the instruction', () => {
        const instruction = buildProbeStrategyInstruction(['ocean'], ['fire', 'rain']);
        assert.ok(instruction.includes('fire, rain'));
    });

    it('returns a non-empty string', () => {
        const instruction = buildProbeStrategyInstruction([], []);
        assert.ok(instruction.length > 0);
    });
});

// â”€â”€â”€ defaultEndpointFor â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('defaultEndpointFor', () => {
    it('gemini â†’ generativelanguage.googleapis.com (env fallback)', () => {
        const saved = process.env.GEMINI_API_URL;
        delete process.env.GEMINI_API_URL;
        try {
            const url = defaultEndpointFor('gemini');
            assert.ok(url.includes('generativelanguage.googleapis.com'));
        } finally {
            if (saved !== undefined) process.env.GEMINI_API_URL = saved;
        }
    });

    it('gemini â†’ uses GEMINI_API_URL when set', () => {
        process.env.GEMINI_API_URL = 'https://custom.example.com/gemini';
        try {
            const url = defaultEndpointFor('gemini');
            assert.equal(url, 'https://custom.example.com/gemini');
        } finally {
            delete process.env.GEMINI_API_URL;
        }
    });

    it('openai â†’ api.openai.com/v1', () => {
        assert.equal(defaultEndpointFor('openai'), 'https://api.openai.com/v1');
    });

    it('anthropic â†’ api.anthropic.com/v1/messages', () => {
        assert.equal(defaultEndpointFor('anthropic'), 'https://api.anthropic.com/v1/messages');
    });

    it('custom â†’ empty string (user always supplies endpoint)', () => {
        assert.equal(defaultEndpointFor('custom'), '');
    });

    it('unknown provider â†’ empty string', () => {
        assert.equal(defaultEndpointFor('unknown_provider'), '');
    });
});

// â”€â”€â”€ promptHitsBlacklist â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('promptHitsBlacklist', () => {
    it('returns true when the prompt contains a blacklist word', () => {
        assert.equal(promptHitsBlacklist('the water flows gently', ['water', 'fire']), true);
    });

    it('is case-insensitive', () => {
        assert.equal(promptHitsBlacklist('The Water flows', ['water']), true);
    });

    it('returns false when no blacklist words are present', () => {
        assert.equal(promptHitsBlacklist('the mountain stands tall', ['water', 'fire', 'ocean']), false);
    });

    it('returns false for an empty blacklist', () => {
        assert.equal(promptHitsBlacklist('anything goes here', []), false);
    });

    it('returns false for an empty prompt', () => {
        assert.equal(promptHitsBlacklist('', ['water']), false);
    });

    it('matches substrings (current behavior â€” "waterfall" contains "water")', () => {
        assert.equal(promptHitsBlacklist('the waterfall is beautiful', ['water']), true);
    });
});

// â”€â”€â”€ deriveWordDifficulty â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('deriveWordDifficulty', () => {
    const TARGET = ['ocean', 'dawn', 'stone'];

    it('assigns low difficulty to words matched in zero-shot', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean', 'dawn'] };
        const result = deriveWordDifficulty(TARGET, zeroShot, oneShot, {});
        assert.equal(result.ocean.difficulty, 'low');
        assert.equal(result.ocean.matchedZeroShot, true);
        assert.equal(result.ocean.matchedOneShot, true);
    });

    it('assigns medium difficulty to words matched only after one-shot feedback', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean', 'dawn'] };
        const result = deriveWordDifficulty(TARGET, zeroShot, oneShot, {});
        assert.equal(result.dawn.difficulty, 'medium');
        assert.equal(result.dawn.matchedZeroShot, false);
        assert.equal(result.dawn.matchedOneShot, true);
    });

    it('assigns high difficulty to words matched in neither probe', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean', 'dawn'] };
        const result = deriveWordDifficulty(TARGET, zeroShot, oneShot, {});
        assert.equal(result.stone.difficulty, 'high');
        assert.equal(result.stone.matchedZeroShot, false);
        assert.equal(result.stone.matchedOneShot, false);
    });

    it('computes embeddabilityScore as embeddabilityCount / 10', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean'] };
        const dict = { ocean: { embeddabilityCount: 8 } };
        const result = deriveWordDifficulty(['ocean'], zeroShot, oneShot, dict);
        assert.equal(result.ocean.embeddabilityScore, 0.8);
    });

    it('sets embeddabilityScore to null when embeddabilityCount is absent from entry', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean'] };
        const dict = { ocean: {} };
        const result = deriveWordDifficulty(['ocean'], zeroShot, oneShot, dict);
        assert.equal(result.ocean.embeddabilityScore, null);
    });

    it('sets embeddabilityScore to null when no dictionary entry exists', () => {
        const zeroShot = { wordsMatched: ['ocean'] };
        const oneShot  = { allMatched: ['ocean'] };
        const result = deriveWordDifficulty(['ocean'], zeroShot, oneShot, {});
        assert.equal(result.ocean.embeddabilityScore, null);
    });

    it('returns an empty object for empty target words', () => {
        const result = deriveWordDifficulty([], { wordsMatched: [] }, { allMatched: [] }, {});
        assert.deepEqual(result, {});
    });

    it('computes evocabilityScore as evocabilityCount / 10 when provided', () => {
        const zeroShot = { wordsMatched: [] };
        const oneShot  = { allMatched: [] };
        const evo = { ocean: { evocabilityCount: 3 } };
        const result = deriveWordDifficulty(['ocean'], zeroShot, oneShot, {}, evo);
        assert.equal(result.ocean.evocabilityScore, 0.3);
    });

    it('sets evocabilityScore to null when evocability data is absent', () => {
        const result = deriveWordDifficulty(
            ['ocean'],
            { wordsMatched: [] },
            { allMatched: [] },
            {}
        );
        assert.equal(result.ocean.evocabilityScore, null);
    });
});

// â”€â”€â”€ evocability helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('buildEvocabilityInstruction', () => {
    it('names the category theme and bans the target word', () => {
        const text = buildEvocabilityInstruction('copper', 'materials');
        assert.ok(text.includes('materials'));
        assert.ok(text.includes('copper'));
        assert.ok(/do not use/i.test(text));
        assert.ok(text.includes('---'));
    });
});

describe('countEvocabilityHits', () => {
    it('counts haikus that leak the banned word', () => {
        const haikus = [
            'Copper glints below',
            'Silent ridge at dusk',
            'Ore-bright copper rain',
        ];
        assert.equal(countEvocabilityHits(haikus, 'copper'), 2);
    });

    it('is case-insensitive and handles empty input', () => {
        assert.equal(countEvocabilityHits(['COPPER veins'], 'copper'), 1);
        assert.equal(countEvocabilityHits([], 'copper'), 0);
        assert.equal(countEvocabilityHits(null, 'copper'), 0);
    });
});

// â”€â”€â”€ mapProviderError â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('mapProviderError', () => {
    it('429 with retryAfterSeconds â†’ resource-exhausted with seconds in message', () => {
        const r = mapProviderError(429, { retryAfterSeconds: 3 });
        assert.equal(r.code, 'resource-exhausted');
        assert.ok(r.message.includes('3s'));
    });

    it('429 without retryAfterSeconds â†’ generic wait message', () => {
        const r = mapProviderError(429, {});
        assert.equal(r.code, 'resource-exhausted');
        assert.ok(r.message.includes('Too many requests'));
    });

    it('400 with billing keyword â†’ billing message', () => {
        const r = mapProviderError(400, { providerMessage: 'insufficient credits in your account' });
        assert.equal(r.code, 'invalid-argument');
        assert.ok(/credit|balance|insufficient/i.test(r.message));
    });

    it('400 with "billing" keyword â†’ billing message', () => {
        const r = mapProviderError(400, { providerMessage: 'billing account suspended' });
        assert.equal(r.code, 'invalid-argument');
        assert.ok(/credit|balance|insufficient/i.test(r.message));
    });

    it('400 without billing keyword â†’ prompt-rejected message', () => {
        const r = mapProviderError(400, { providerMessage: 'bad request format' });
        assert.equal(r.code, 'invalid-argument');
        assert.ok(r.message.includes('rejected by the AI'));
    });

    it('401 â†’ permission-denied', () => {
        const r = mapProviderError(401, {});
        assert.equal(r.code, 'permission-denied');
    });

    it('403 â†’ permission-denied', () => {
        const r = mapProviderError(403, {});
        assert.equal(r.code, 'permission-denied');
    });

    it('401 with non-gemini provider â†’ API key rejected message', () => {
        const r = mapProviderError(401, { provider: 'openai' });
        assert.ok(r.message.toLowerCase().includes('api key'));
    });

    it('401 with gemini provider â†’ auth error / contact support', () => {
        const r = mapProviderError(401, { provider: 'gemini' });
        assert.ok(r.message.includes('authentication error'));
    });

    it('500 â†’ unavailable', () => {
        assert.equal(mapProviderError(500, {}).code, 'unavailable');
    });

    it('502 â†’ unavailable', () => {
        assert.equal(mapProviderError(502, {}).code, 'unavailable');
    });

    it('503 â†’ unavailable', () => {
        assert.equal(mapProviderError(503, {}).code, 'unavailable');
    });

    it('0 (network error) â†’ internal with "network" in message', () => {
        const r = mapProviderError(0, {});
        assert.equal(r.code, 'internal');
        assert.ok(r.message.includes('network'));
    });

    it('unknown status â†’ internal with status code in message', () => {
        const r = mapProviderError(418, {});
        assert.equal(r.code, 'internal');
        assert.ok(r.message.includes('418'));
    });

    it('result always has code and message string fields', () => {
        const r = mapProviderError(429, {});
        assert.equal(typeof r.code, 'string');
        assert.equal(typeof r.message, 'string');
    });

    it('works with no options argument (default opts)', () => {
        assert.doesNotThrow(() => mapProviderError(429));
    });
});

// â”€â”€â”€ isValidArchiveDate â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('isValidArchiveDate', () => {
    const today = '2026-07-07';

    it('accepts a well-formed past date', () => {
        assert.equal(isValidArchiveDate('2026-07-06', today), true);
        assert.equal(isValidArchiveDate('2025-12-31', today), true);
    });

    it('rejects today and future dates â€” practice is archive-only', () => {
        assert.equal(isValidArchiveDate('2026-07-07', today), false);
        assert.equal(isValidArchiveDate('2026-07-08', today), false);
    });

    it('rejects malformed strings and non-strings', () => {
        assert.equal(isValidArchiveDate('07/06/2026', today), false);
        assert.equal(isValidArchiveDate('2026-7-6', today), false);
        assert.equal(isValidArchiveDate('', today), false);
        assert.equal(isValidArchiveDate(null, today), false);
        assert.equal(isValidArchiveDate(42, today), false);
    });

    it('rejects impossible calendar dates that match the pattern', () => {
        assert.equal(isValidArchiveDate('2026-02-30', today), false);
        assert.equal(isValidArchiveDate('2026-13-01', today), false);
    });
});

// â”€â”€â”€ auditSession â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

describe('auditSession', () => {
    const legitWin = () => ({
        status: 'completed',
        cheated: false,
        targetWords: ['moon', 'river', 'stone'],
        matchedWords: ['moon', 'river', 'stone'],
        matchedWordsCount: 3,
        isWin: true,
        result: 'victory',
        attempts: 3,
        totalTokens: 300,
        efficiencyScore: 3 * 10 + 30,
        attemptsData: [
            { totalTokens: 100, foundWords: ['moon'] },
            { totalTokens: 100, foundWords: ['river'] },
            { totalTokens: 100, foundWords: ['stone'] },
        ],
    });

    it('legit victory produces no corrections (no write loop)', () => {
        assert.deepEqual(auditSession(legitWin()), { corrections: null, reasons: [] });
    });

    it('skips a genuine in-progress doc and a null doc', () => {
        const inProgress = {
            status: 'in_progress',
            cheated: false,
            targetWords: ['moon', 'river', 'stone'],
        };
        assert.equal(auditSession(inProgress).corrections, null);
        assert.equal(auditSession(null).corrections, null);
    });

    // Phase 0.1 / review R1 — the audit must not be bypassed by flipping one field.
    it('voids an in-progress doc that claims a ranked victory', () => {
        const forged = { ...legitWin(), status: 'in_progress' };
        const { corrections, reasons } = auditSession(forged);
        assert.ok(corrections, 'forged in-progress victory must be corrected');
        assert.equal(corrections.isWin, false);
        assert.equal(corrections.result, 'defeat');
        assert.equal(corrections.efficiencyScore, null);
        assert.equal(corrections.scoreAudited, true);
        assert.ok(reasons.includes('efficiencyScore'));
    });

    it('voids an in-progress doc that has only a score and no attemptsData', () => {
        const forged = {
            status: 'in_progress',
            targetWords: ['moon', 'river', 'stone'],
            efficiencyScore: 10,
        };
        const { corrections } = auditSession(forged);
        assert.ok(corrections);
        assert.equal(corrections.efficiencyScore, null);
    });

    it('voids a completed victory that has no attemptsData', () => {
        const { corrections } = auditSession({ ...legitWin(), attemptsData: undefined });
        assert.ok(corrections, 'evidence-free victory must be corrected');
        assert.equal(corrections.isWin, false);
        assert.equal(corrections.result, 'defeat');
        assert.equal(corrections.efficiencyScore, null);
        assert.deepEqual(corrections.matchedWords, []);
        assert.equal(corrections.attempts, 0);
        assert.equal(corrections.totalTokens, 0);
    });

    it('does not rewrite an already-voided evidence-free doc (no write loop)', () => {
        const voided = {
            status: 'completed',
            cheated: false,
            targetWords: ['moon', 'river', 'stone'],
            matchedWords: [],
            matchedWordsCount: 0,
            isWin: false,
            result: 'defeat',
            attempts: 0,
            totalTokens: 0,
            efficiencyScore: null,
        };
        assert.deepEqual(auditSession(voided), { corrections: null, reasons: [] });
    });

    it('recomputes a tampered efficiencyScore', () => {
        const { corrections, reasons } = auditSession({ ...legitWin(), efficiencyScore: 1 });
        assert.equal(corrections.efficiencyScore, 60);
        assert.ok(reasons.includes('efficiencyScore'));
        assert.equal(corrections.scoreAudited, true);
    });

    it('rebuilds attempts and totalTokens from attemptsData', () => {
        const { corrections } = auditSession({ ...legitWin(), attempts: 1, totalTokens: 5, efficiencyScore: 10 });
        assert.equal(corrections.attempts, 3);
        assert.equal(corrections.totalTokens, 300);
        assert.equal(corrections.efficiencyScore, 60);
    });

    it('nulls the score on cheated and non-win sessions', () => {
        const cheat = auditSession({ ...legitWin(), cheated: true });
        assert.equal(cheat.corrections.efficiencyScore, null);

        const partialAttempts = [
            { totalTokens: 100, foundWords: ['moon'] },
            { totalTokens: 100, foundWords: [] },
            { totalTokens: 100, foundWords: [] },
        ];
        const loss = auditSession({
            ...legitWin(),
            attemptsData: partialAttempts,
            matchedWords: ['moon'], matchedWordsCount: 1,
            isWin: false, result: 'defeat', efficiencyScore: 60,
        });
        assert.equal(loss.corrections.efficiencyScore, null);
    });

    it('corrects an isWin flag that contradicts the matched words', () => {
        const { corrections } = auditSession({ ...legitWin(), isWin: false, result: 'defeat', efficiencyScore: null });
        assert.equal(corrections.isWin, true);
        assert.equal(corrections.result, 'victory');
        assert.equal(corrections.efficiencyScore, 60);
    });

    it('rebuilds matchedWords from attemptsData.foundWords, not the client-written field', () => {
        // Forged session: claims a full win with a cheap 1-attempt score, but only
        // one word actually appears anywhere in attemptsData.
        const forged = {
            ...legitWin(),
            matchedWords: ['moon', 'river', 'stone'],
            matchedWordsCount: 3,
            isWin: true,
            result: 'victory',
            attempts: 1,
            totalTokens: 5,
            efficiencyScore: 10,
            attemptsData: [{ totalTokens: 5, foundWords: ['moon'] }],
        };
        const { corrections, reasons } = auditSession(forged);
        assert.deepEqual(corrections.matchedWords, ['moon']);
        assert.equal(corrections.matchedWordsCount, 1);
        assert.equal(corrections.isWin, false);
        assert.equal(corrections.result, 'defeat');
        assert.equal(corrections.efficiencyScore, null);
        assert.ok(reasons.includes('matchedWords'));
    });

    it('does not flag matchedWords when it matches attemptsData regardless of stored order', () => {
        const reordered = { ...legitWin(), matchedWords: ['stone', 'moon', 'river'] };
        const { corrections } = auditSession(reordered);
        assert.equal(corrections, null);
    });

    it('counts foundWords on violation attempts too — a blacklist hit does not erase a real match', () => {
        const withViolation = {
            ...legitWin(),
            attemptsData: [
                { totalTokens: 100, foundWords: ['moon'], isViolation: true },
                { totalTokens: 100, foundWords: ['river'] },
                { totalTokens: 100, foundWords: ['stone'] },
            ],
        };
        assert.deepEqual(auditSession(withViolation), { corrections: null, reasons: [] });
    });
});


// Phase 0.3 / review R2 - server-recorded attempt log.
// artyGenerateHaiku records tokens and matches the client cannot write; the
// audit treats that log as the floor for attempts/tokens and the authority
// for which target words were really matched.
describe('buildAttemptRecord', () => {
    const base = {
        responseText: 'The Moon rises over the river',
        targetWords: ['moon', 'river', 'stone'],
        userPromptTokens: 12,
        outputTokens: 20,
        ts: 1700000000000,
    };

    it('finds target words case-insensitively, mirroring the client match rule', () => {
        const rec = buildAttemptRecord(base);
        assert.deepEqual(rec.foundWords, ['moon', 'river']);
    });

    it('totals tokens as userPromptTokens + outputTokens (the player score basis)', () => {
        const rec = buildAttemptRecord(base);
        assert.equal(rec.totalTokens, 32);
        assert.equal(rec.userPromptTokens, 12);
        assert.equal(rec.outputTokens, 20);
        assert.equal(rec.ts, 1700000000000);
    });

    it('caps stored response text at 500 chars', () => {
        const rec = buildAttemptRecord({ ...base, responseText: 'x'.repeat(900) });
        assert.equal(rec.response.length, 500);
    });

    it('tolerates missing token counts', () => {
        const rec = buildAttemptRecord({ ...base, userPromptTokens: undefined, outputTokens: undefined });
        assert.equal(rec.totalTokens, 0);
    });
});

describe('auditSession with a server attempt log', () => {
    const targets = ['moon', 'river', 'stone'];
    const serverLog = () => [
        { totalTokens: 100, foundWords: ['moon'] },
        { totalTokens: 100, foundWords: ['river'] },
        { totalTokens: 100, foundWords: ['stone'] },
    ];
    const claimedWin = (over = {}) => ({
        status: 'completed',
        cheated: false,
        targetWords: targets,
        matchedWords: targets,
        matchedWordsCount: 3,
        isWin: true,
        result: 'victory',
        attempts: 3,
        totalTokens: 300,
        efficiencyScore: 60,
        attemptsData: [
            { totalTokens: 100, foundWords: ['moon'] },
            { totalTokens: 100, foundWords: ['river'] },
            { totalTokens: 100, foundWords: ['stone'] },
        ],
        ...over,
    });

    it('a session that agrees with the server log produces no corrections', () => {
        assert.deepEqual(
            auditSession(claimedWin(), { serverAttempts: serverLog() }),
            { corrections: null, reasons: [] }
        );
    });

    it('raises forged-low tokens to the server total (R2: totalTokens:5)', () => {
        const forged = claimedWin({
            attempts: 1,
            totalTokens: 5,
            efficiencyScore: 10,
            attemptsData: [{ totalTokens: 5, foundWords: ['moon', 'river', 'stone'] }],
        });
        const { corrections } = auditSession(forged, { serverAttempts: serverLog() });
        assert.equal(corrections.attempts, 3);
        assert.equal(corrections.totalTokens, 300);
        assert.equal(corrections.efficiencyScore, 60);
    });

    it('drops matches the server never saw, voiding a forged win', () => {
        const forged = claimedWin();
        const oneMatch = [{ totalTokens: 100, foundWords: ['moon'] }];
        const { corrections } = auditSession(forged, { serverAttempts: oneMatch });
        assert.deepEqual(corrections.matchedWords, ['moon']);
        assert.equal(corrections.isWin, false);
        assert.equal(corrections.result, 'defeat');
        assert.equal(corrections.efficiencyScore, null);
    });

    it('keeps client-only violation attempts on top of the server count', () => {
        const withViolation = claimedWin({
            attempts: 4,
            efficiencyScore: 4 * 10 + 30,
            attemptsData: [
                { totalTokens: 0, foundWords: [], isViolation: true },
                { totalTokens: 100, foundWords: ['moon'] },
                { totalTokens: 100, foundWords: ['river'] },
                { totalTokens: 100, foundWords: ['stone'] },
            ],
        });
        assert.deepEqual(
            auditSession(withViolation, { serverAttempts: serverLog() }),
            { corrections: null, reasons: [] }
        );
    });

    it('does not trust a cheated session matches from the server log (cheats are client-only)', () => {
        const cheat = claimedWin({ cheated: true, efficiencyScore: null });
        const { corrections } = auditSession(cheat, { serverAttempts: [] });
        assert.equal(corrections, null);
    });

    it('voids a post-cutover victory that has no server log at all', () => {
        const { corrections } = auditSession(claimedWin(), { serverAttempts: null, requireServerLog: true });
        assert.ok(corrections);
        assert.equal(corrections.isWin, false);
        assert.equal(corrections.efficiencyScore, null);
    });

    it('legacy sessions without a log still audit client-side when the log is not required', () => {
        assert.deepEqual(
            auditSession(claimedWin(), { serverAttempts: null, requireServerLog: false }),
            { corrections: null, reasons: [] }
        );
    });
});

// Phase 0.5 / review R5 - a live game that crosses midnight keeps its own day.
describe('resolveAttemptDay', () => {
    const todayKey = '2026-12-02';

    it('defaults to today and records the attempt (old clients)', () => {
        assert.deepEqual(resolveAttemptDay({ todayKey }), { dateKey: todayKey, record: true });
    });

    it('accepts a live game from today or yesterday and records it', () => {
        assert.deepEqual(resolveAttemptDay({ liveDate: '2026-12-02', todayKey }), { dateKey: '2026-12-02', record: true });
        assert.deepEqual(resolveAttemptDay({ liveDate: '2026-12-01', todayKey }), { dateKey: '2026-12-01', record: true });
    });

    it('rejects a live date that is older, future or malformed', () => {
        for (const liveDate of ['2026-11-30', '2026-12-03', 'yesterday', 7]) {
            assert.ok(resolveAttemptDay({ liveDate, todayKey }).error, String(liveDate));
        }
    });

    it('treats gameDate as practice: archive only, never recorded', () => {
        assert.deepEqual(resolveAttemptDay({ gameDate: '2026-11-02', todayKey }), { dateKey: '2026-11-02', record: false });
        assert.ok(resolveAttemptDay({ gameDate: todayKey, todayKey }).error);
    });

    it('rejects a request naming both', () => {
        assert.ok(resolveAttemptDay({ gameDate: '2026-11-02', liveDate: todayKey, todayKey }).error);
    });
});

describe('auditSweepDates', () => {
    it('covers yesterday and the day before, so late finishers are re-checked', () => {
        assert.deepEqual(auditSweepDates(new Date('2026-12-02T00:30:00Z')), ['2026-12-01', '2026-11-30']);
    });

    it('crosses month and year boundaries', () => {
        assert.deepEqual(auditSweepDates(new Date('2027-01-01T00:30:00Z')), ['2026-12-31', '2026-12-30']);
    });
});

// Phase 1 / review R6 - nothing readable before game over may solve the puzzle.
describe('splitAiEvaluation', () => {
    const full = {
        model: 'm',
        wordDifficulty: { moon: { difficulty: 'low' } },
        summary: { zeroShotScore: 1, oneShotScore: 3, hardestWord: null },
        zeroShot: { prompt: 'SECRET-0', response: 'r0' },
        oneShot: { prompt: 'SECRET-1', response: 'r1' },
    };

    it('keeps prompts and probe replies out of the public half', () => {
        const { publicPart } = splitAiEvaluation(full);
        assert.ok(!JSON.stringify(publicPart).includes('SECRET'));
        assert.deepEqual(Object.keys(publicPart).sort(), ['model', 'summary', 'wordDifficulty']);
    });

    it('puts both probes in the reveal half', () => {
        assert.deepEqual(splitAiEvaluation(full).reveal, { zeroShot: full.zeroShot, oneShot: full.oneShot });
    });

    it('does not let an unknown new field default to public', () => {
        const { publicPart } = splitAiEvaluation({ ...full, fewShot: { prompt: 'SECRET-2' } });
        assert.ok(!JSON.stringify(publicPart).includes('SECRET'));
    });
});

describe('canRevealTrainingLog', () => {
    const base = { date: '2026-12-02', todayKey: '2026-12-02', uid: 'alice' };
    const done = { userId: 'alice', gameDate: '2026-12-02', status: 'completed' };

    it('allows the owner of a completed session for that day', () => {
        assert.equal(canRevealTrainingLog({ ...base, session: done }), true);
    });

    it('refuses without a completed session of your own for that day', () => {
        for (const session of [null, { ...done, status: 'in_progress' }, { ...done, userId: 'bob' }, { ...done, gameDate: '2026-12-01' }]) {
            assert.equal(canRevealTrainingLog({ ...base, session }), false, JSON.stringify(session));
        }
    });

    it('treats yesterday as still live (a game can cross midnight)', () => {
        assert.equal(canRevealTrainingLog({ ...base, date: '2026-12-01', session: null }), false);
    });

    it('opens older days to anyone, and never future or malformed ones', () => {
        assert.equal(canRevealTrainingLog({ ...base, date: '2026-11-30', session: null }), true);
        assert.equal(canRevealTrainingLog({ ...base, date: '2026-12-03', session: done }), false);
        assert.equal(canRevealTrainingLog({ ...base, date: 'x', session: done }), false);
    });
});

// Phase 2.5 - the server formula must match the frontend on the same fixtures.
describe('scoring parity (shared fixtures)', () => {
    const cases = JSON.parse(readFileSync(new URL('../../shared/scoring-cases.json', import.meta.url), 'utf8'));
    for (const { score, ...input } of cases) {
        it(`attempts ${input.attempts} tokens ${input.totalTokens}`, () => {
            assert.equal(computeEfficiencyScore(input), score);
        });
    }
});

// Phase 2.6 - a longer word containing the target is not a leak of the target.
describe('countEvocabilityHits word boundaries', () => {
    it('does not count rain inside rainbow or train', () => {
        assert.equal(countEvocabilityHits(['a rainbow arcs', 'the night train'], 'rain'), 0);
    });

    it('counts the word itself, any case, next to punctuation', () => {
        assert.equal(countEvocabilityHits(['Rain, at last', 'soft rain.', 'no match'], 'rain'), 2);
    });
});
