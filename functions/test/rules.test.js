/**
 * Firestore security rules tests (need the emulator).
 * Run: npm run test:rules
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
    initializeTestEnvironment,
    assertSucceeds,
    assertFails,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';

let env;

before(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-aoi',
        firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') },
    });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const dbFor = (uid) => env.authenticatedContext(uid).firestore();

const started = () => ({
    sessionId: 's1', userId: 'alice', gameDate: '2026-12-01',
    targetWords: ['moon', 'river', 'stone'], status: 'in_progress', cheated: false,
});
const finished = () => ({
    ...started(), status: 'completed', result: 'defeat', isWin: false,
    attempts: 5, totalTokens: 500, matchedWords: ['moon'], matchedWordsCount: 1,
    efficiencyScore: null, attemptsData: [{ totalTokens: 500, foundWords: ['moon'] }],
});

async function seed(data) {
    await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'sessions', 's1'), data);
    });
}
const ref = (uid = 'alice') => doc(dbFor(uid), 'sessions', 's1');

describe('sessions rules', () => {
    it('owner can start a session and then finish it', async () => {
        await assertSucceeds(setDoc(ref(), started(), { merge: true }));
        await assertSucceeds(setDoc(ref(), finished(), { merge: true }));
    });

    it('owner can create a session that is already finished (instant cheat win)', async () => {
        await assertSucceeds(setDoc(ref(), finished(), { merge: true }));
    });

    // Phase 0.4 / review R2 - finished scores are write-once.
    for (const [name, patch] of [
        ['efficiencyScore', { efficiencyScore: 1 }],
        ['result', { result: 'victory' }],
        ['isWin', { isWin: true }],
        ['attempts', { attempts: 1 }],
        ['totalTokens', { totalTokens: 5 }],
        ['matchedWords', { matchedWords: ['moon', 'river', 'stone'] }],
        ['matchedWordsCount', { matchedWordsCount: 3 }],
        ['attemptsData', { attemptsData: [] }],
        ['status', { status: 'in_progress' }],
        ['cheated', { cheated: true }],
        ['gameDate', { gameDate: '2026-12-09' }],
        ['targetWords', { targetWords: ['moon'] }],
    ]) {
        it(`owner cannot change ${name} after completion`, async () => {
            await seed(finished());
            await assertFails(updateDoc(ref(), patch));
        });
    }

    it('owner can still edit a non-scored field after completion', async () => {
        await seed(finished());
        await assertSucceeds(updateDoc(ref(), { displayName: 'Alice' }));
    });

    it('re-saving identical finished values is allowed', async () => {
        await seed(finished());
        await assertSucceeds(setDoc(ref(), finished(), { merge: true }));
    });

    it('owner cannot re-forge a doc the audit voided while in progress', async () => {
        await seed({ ...started(), isWin: false, result: 'defeat', efficiencyScore: null, scoreAudited: true });
        await assertFails(updateDoc(ref(), { isWin: true, result: 'victory', efficiencyScore: 10 }));
    });

    it('client cannot set audit fields on create', async () => {
        await assertFails(setDoc(ref(), { ...finished(), scoreAudited: true }));
        await assertFails(setDoc(ref(), { ...finished(), auditedAt: new Date() }));
    });

    it('client cannot set audit fields on update', async () => {
        await seed(started());
        await assertFails(updateDoc(ref(), { scoreAudited: true }));
    });

    it('another user cannot update the session', async () => {
        await seed(started());
        await assertFails(updateDoc(ref('mallory'), { displayName: 'x' }));
    });
});

describe('dailyReveals rules', () => {
    it('is closed to clients', async () => {
        const r = doc(dbFor('alice'), 'dailyReveals', '2026-12-01');
        await assertFails(getDoc(r));
        await assertFails(setDoc(r, { oneShot: {} }));
    });
});

describe('sessionAttempts rules', () => {
    it('is closed to clients, including the owner', async () => {
        const r = doc(dbFor('alice'), 'sessionAttempts', 's1');
        await assertFails(getDoc(r));
        await assertFails(setDoc(r, { userId: 'alice', attempts: [] }));
    });
});

describe('merged ownership rules', () => {
    const events = (uid) => doc(dbFor(uid), 'sessionEvents', 's1');

    it('lets the owner create, append and read session events, and nobody else', async () => {
        await assertSucceeds(setDoc(events('alice'), { userId: 'alice', events: ['a'] }, { merge: true }));
        await assertSucceeds(setDoc(events('alice'), { userId: 'alice', events: ['b'] }, { merge: true }));
        await assertSucceeds(getDoc(events('alice')));
        await assertFails(getDoc(events('mallory')));
        await assertFails(setDoc(events('mallory'), { userId: 'mallory' }, { merge: true }));
    });

    it('closes the legacy leaderboard to writes', async () => {
        await assertFails(setDoc(doc(dbFor('alice'), 'leaderboard', 'x'), { score: 1 }));
    });

    it('no longer lets anyone claim a session that has no owner', async () => {
        await seed({ sessionId: 's1', gameDate: '2026-12-01' });
        await assertFails(updateDoc(ref('mallory'), { userId: 'mallory' }));
    });
});
