/**
 * Firebase Cloud Functions for Art of Intent
 *
 * Functions:
 * - artyGenerateHaiku:   Generate haiku via AI Gateway (callable). Supports BYOM.
 * - saveUserSettings:    Encrypt + store user's AI provider settings (callable).
 * - generateDailyWords:  Generate daily target/blacklist words (scheduled).
 * - forceUpdateDailyWords: Admin-only regeneration (callable).
 * - auditDailySessions:  Nightly recompute of session scores (scheduled).
 */

import {onCall, HttpsError} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore, FieldValue} from 'firebase-admin/firestore';
import logger from 'firebase-functions/logger';
import {routeToProvider} from './gateway/index.js';
import {encryptApiKey, decryptApiKey} from './crypto.js';
import {
    buildSystemInstruction,
    defaultEndpointFor,
    buildProbeStrategyInstruction,
    promptHitsBlacklist,
    deriveWordDifficulty,
    mapProviderError,
    resolveAttemptDay,
    auditSweepDates,
    splitAiEvaluation,
    canRevealTrainingLog,
    auditSession,
    buildAttemptRecord,
    buildEvocabilityInstruction,
    countEvocabilityHits,
} from './game-logic.js';

// Initialize Firebase Admin
initializeApp({
    databaseId: 'alpha'
});
const db = getFirestore();
db.settings({ databaseId: 'alpha' });

const wordPools = {
    nature: [
        'mountain', 'river', 'forest', 'ocean', 'desert', 'valley', 'meadow', 'canyon',
        'cliff', 'cave', 'island', 'shore', 'reef', 'tundra', 'jungle', 'plain',
        'glacier', 'swamp', 'marsh', 'dune', 'volcano', 'crater', 'lagoon', 'plateau',
        'ridge', 'peak', 'grove', 'thicket', 'wetland', 'oasis', 'cavern', 'abyss'
    ],
    weather: [
        'rain', 'snow', 'wind', 'storm', 'thunder', 'lightning', 'fog', 'mist',
        'hail', 'sleet', 'blizzard', 'drought', 'monsoon', 'cyclone', 'tornado', 'breeze',
        'gale', 'gust', 'tempest', 'cloud', 'rainbow', 'frost', 'dew', 'humidity',
        'overcast', 'shower', 'downpour', 'heatwave', 'chill', 'flurry', 'smog', 'haze'
    ],
    time: [
        'dawn', 'dusk', 'midnight', 'noon', 'twilight', 'sunrise', 'sunset', 'evening',
        'morning', 'night', 'afternoon', 'day', 'week', 'month', 'year', 'century',
        'second', 'minute', 'hour', 'moment', 'instant', 'eternal', 'future', 'past',
        'era', 'epoch', 'age', 'forever', 'today', 'tomorrow', 'yesterday', 'history'
    ],
    seasons: [
        'spring', 'summer', 'autumn', 'winter', 'harvest', 'bloom', 'thaw', 'solstice',
        'equinox', 'dry', 'wet', 'migration', 'hibernation', 'growth', 'decay', 'rebirth',
        'cycle', 'season', 'festival', 'planting', 'reaping', 'fallow', 'dormant', 'ripen'
    ],
    emotions: [
        'joy', 'sorrow', 'peace', 'longing', 'wonder', 'fear', 'hope', 'love',
        'anger', 'rage', 'bliss', 'calm', 'envy', 'pride', 'guilt', 'shame',
        'awe', 'grief', 'delight', 'panic', 'courage', 'anxiety', 'nostalgia', 'regret',
        'passion', 'mercy', 'pity', 'boredom', 'relief', 'surprise', 'trust', 'doubt'
    ],
    elements: [
        'fire', 'water', 'earth', 'air', 'stone', 'flame', 'wave', 'spark',
        'metal', 'iron', 'gold', 'silver', 'copper', 'wood', 'crystal', 'glass',
        'ash', 'dust', 'smoke', 'ice', 'magma', 'steam', 'vapor', 'plasma',
        'clay', 'sand', 'mud', 'soil', 'rock', 'pebble', 'gravel', 'lava'
    ],
    creatures: [
        'bird', 'fish', 'deer', 'wolf', 'bear', 'eagle', 'fox', 'owl',
        'lion', 'tiger', 'whale', 'shark', 'snake', 'frog', 'hawk', 'crow',
        'ant', 'bee', 'spider', 'butterfly', 'moth', 'beetle', 'cricket', 'worm',
        'turtle', 'lizard', 'crane', 'swan', 'raven', 'mouse', 'rat', 'rabbit'
    ],
    plants: [
        'tree', 'flower', 'grass', 'leaf', 'seed', 'root', 'branch', 'petal',
        'rose', 'lily', 'oak', 'pine', 'moss', 'fern', 'vine', 'thorn',
        'bark', 'stem', 'fruit', 'berry', 'grain', 'wheat', 'corn', 'rice',
        'weed', 'bush', 'shrub', 'cactus', 'palm', 'willow', 'maple', 'ivy'
    ],
    cosmos: [
        'star', 'planet', 'moon', 'sun', 'comet', 'asteroid', 'meteor', 'galaxy',
        'nebula', 'orbit', 'space', 'void', 'universe', 'cosmos', 'eclipse', 'constellation',
        'gravity', 'light', 'dark', 'blackhole', 'supernova', 'solar', 'lunar', 'alien',
        'sky', 'horizon', 'zenith', 'nadir', 'zodiac', 'stardust', 'vacuum', 'rocket'
    ],
    structures: [
        'house', 'home', 'castle', 'tower', 'bridge', 'wall', 'gate', 'door',
        'ruin', 'temple', 'shrine', 'city', 'village', 'town', 'road', 'path',
        'stairs', 'room', 'roof', 'floor', 'window', 'fence', 'garden', 'park',
        'pyramid', 'monument', 'statue', 'pillar', 'arch', 'dome', 'tunnel', 'mine'
    ],
    abstract: [
        'life', 'death', 'soul', 'mind', 'dream', 'memory', 'truth', 'lie',
        'fate', 'luck', 'wish', 'secret', 'idea', 'thought', 'knowledge', 'wisdom',
        'power', 'energy', 'spirit', 'ghost', 'magic', 'spell', 'curse', 'blessing',
        'art', 'music', 'song', 'dance', 'word', 'silence', 'noise', 'sound'
    ],
    textures: [
        'smooth', 'rough', 'soft', 'hard', 'sharp', 'dull', 'sticky', 'wet',
        'dry', 'slime', 'oil', 'grease', 'rust', 'rot', 'mold', 'silk',
        'velvet', 'wool', 'cotton', 'leather', 'fur', 'feather', 'scale', 'skin',
        'paper', 'card', 'cloth', 'fabric', 'rope', 'string', 'wire', 'chain'
    ]
};

// ─────────────────────────────────────────────────────────────────────────────
// saveUserSettings — encrypt and persist the user's AI provider config
// ─────────────────────────────────────────────────────────────────────────────

const VALID_PROVIDERS = ['gemini', 'openai', 'anthropic', 'custom'];

/**
 * Store a user's AI provider settings in Firestore.
 * The API key is AES-256-GCM encrypted before writing — the browser never
 * handles the plaintext key after this call.
 *
 * Request data:
 *   {
 *     provider: 'openai' | 'anthropic' | 'gemini' | 'custom',
 *     apiKey:   string,          // plaintext — encrypted server-side
 *     endpoint: string?,         // optional override; defaults to provider default
 *     model:    string?,         // optional model override
 *   }
 *
 * To clear custom settings (revert to built-in Gemini):
 *   { provider: null }
 */
export const saveUserSettings = onCall({
    maxInstances: 5,
    timeoutSeconds: 15,
    memory: '128MiB',
    cors: true,
}, async (request) => {
    if (!request.auth) {
        throw new HttpsError('unauthenticated', 'Must be authenticated to save settings');
    }

    const { provider, apiKey, endpoint, model } = request.data ?? {};

    // Clearing settings
    if (provider === null || provider === undefined) {
        await db.collection('userSettings').doc(request.auth.uid).delete();
        return { success: true, cleared: true };
    }

    if (!VALID_PROVIDERS.includes(provider)) {
        throw new HttpsError('invalid-argument',
            `Invalid provider "${provider}". Must be one of: ${VALID_PROVIDERS.join(', ')}`);
    }

    if (typeof apiKey !== 'string' || apiKey.trim().length === 0) {
        throw new HttpsError('invalid-argument', 'apiKey is required');
    }

    if (apiKey.length > 512) {
        throw new HttpsError('invalid-argument', 'apiKey must be 512 characters or less');
    }

    const encKey = process.env.GATEWAY_ENCRYPTION_KEY;
    if (!encKey) {
        logger.error('GATEWAY_ENCRYPTION_KEY not configured');
        throw new HttpsError('failed-precondition', 'Server configuration error — cannot store settings');
    }

    const encryptedApiKey = await encryptApiKey(apiKey.trim(), encKey);

    const doc = {
        aiProvider: provider,
        aiEndpoint: endpoint || defaultEndpointFor(provider),
        encryptedApiKey,
        keyUpdatedAt: FieldValue.serverTimestamp(),
    };
    if (model) doc.aiModel = model;

    await db.collection('userSettings').doc(request.auth.uid).set(doc, { merge: true });

    logger.info('saveUserSettings_ok', { uid: request.auth.uid, provider });
    return { success: true };
});

// ─────────────────────────────────────────────────────────────────────────────
// artyGenerateHaiku — AI Gateway entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a haiku via the AI Gateway.
 * Routes to the user's configured provider (BYOM) or falls back to built-in Gemini.
 * System prompt is built server-side from Firestore daily words —
 * the client cannot influence or inject the system instruction.
 */
/**
 * Append one attempt to sessionAttempts/{sessionId}. The doc is bound to the
 * first uid that writes it, so a caller cannot pad or poison another player's
 * log by guessing their sessionId. Failure is logged, never thrown: a logging
 * hiccup must not cost the player their haiku. Known trade-off: a lost write
 * leaves a gap in the log. With SERVER_LOG_START_DATE set, that gap can void a
 * legitimate win, so the write is retried once, and the setting stays opt-in.
 */
async function recordServerAttempt({ sessionId, uid, dateKey, record }) {
    const ref = db.collection('sessionAttempts').doc(sessionId);
    for (let attempt = 1; attempt <= 2; attempt++) {
    try {
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (snap.exists && snap.data().userId !== uid) {
                logger.warn('sessionAttempts_owner_mismatch', { sessionId, uid });
                return;
            }
            const attempts = snap.exists ? (snap.data().attempts ?? []) : [];
            tx.set(ref, {
                userId: uid,
                gameDate: dateKey,
                attempts: [...attempts, record],
                updatedAt: FieldValue.serverTimestamp(),
            });
        });
        return;
    } catch (err) {
        logger.error('sessionAttempts_write_failed', { sessionId, uid, attempt, error: err.message });
    }
    }
}

export const artyGenerateHaiku = onCall({
    maxInstances: 10,
    timeoutSeconds: 30,
    memory: '256MiB',
    cors: true
}, async (request) => {
    const {userPrompt, sessionId, gameDate, liveDate} = request.data;

    // Validate authentication
    if (!request.auth) {
        throw new HttpsError('unauthenticated', 'Must be authenticated to generate haiku');
    }

    // Validate input
    if (!userPrompt || typeof userPrompt !== 'string') {
        throw new HttpsError('invalid-argument', 'userPrompt is required and must be a string');
    }

    if (userPrompt.length > 500) {
        throw new HttpsError('invalid-argument', 'userPrompt must be 500 characters or less');
    }

    // The client only selects which day (practice archive, or a live game that
    // crossed midnight) — words and system prompt still load server-side below.
    const todayKey = new Date().toISOString().split('T')[0];
    const day = resolveAttemptDay({gameDate, liveDate, todayKey});
    if (day.error) {
        throw new HttpsError('invalid-argument', day.error);
    }

    try {
        // ── Load the day's words from Firestore (server-side, tamper-proof) ──
        const {dateKey} = day;
        const dailyDoc = await db.collection('dailyWords').doc(dateKey).get();
        if (!dailyDoc.exists) {
            logger.error('Daily words not found for date', {dateKey});
            throw new HttpsError('not-found', 'Daily words not available yet. Please try again later.');
        }
        const {targetWords, blacklistWords} = dailyDoc.data();

        // Build system instruction entirely server-side
        const systemInstruction = buildSystemInstruction(targetWords, blacklistWords);

        // ── Resolve AI provider — BYOM first, built-in Gemini as fallback ────────
        let provider = 'gemini';
        let providerConfig;

        const userSettingsDoc = await db.collection('userSettings').doc(request.auth.uid).get();
        if (userSettingsDoc.exists) {
            const settings = userSettingsDoc.data();
            const encKey = process.env.GATEWAY_ENCRYPTION_KEY;
            if (settings.aiProvider && settings.encryptedApiKey && encKey) {
                try {
                    const apiKey = await decryptApiKey(settings.encryptedApiKey, encKey);
                    provider = settings.aiProvider;
                    providerConfig = {
                        endpoint: settings.aiEndpoint || defaultEndpointFor(provider),
                        apiKey,
                        model: settings.aiModel,
                    };
                } catch (decryptErr) {
                    // Decryption failure (e.g. key rotation) — log and fall back gracefully
                    logger.warn('artyGenerateHaiku_byom_decrypt_failed', {
                        uid: request.auth.uid,
                        error: decryptErr.message,
                    });
                }
            }
        }

        // Fall back to built-in Gemini key
        if (!providerConfig) {
            const geminiApiKey = process.env.GEMINI_API_KEY;
            if (!geminiApiKey) {
                logger.error('GEMINI_API_KEY not configured and no user key present');
                throw new HttpsError('failed-precondition', 'API configuration error');
            }
            provider = 'gemini';
            providerConfig = {
                endpoint: defaultEndpointFor('gemini'),
                apiKey: geminiApiKey,
            };
        }

        const callStart = Date.now();
        logger.info('gateway_request', {
            sessionId,
            userId: request.auth.uid,
            provider,
            promptLength: userPrompt.length,
        });

        // ── Call the AI Gateway ───────────────────────────────────────────────────
        let gatewayResult;
        try {
            gatewayResult = await routeToProvider(provider, systemInstruction, userPrompt, providerConfig);
        } catch (providerErr) {
            const latencyMs = Date.now() - callStart;
            const httpStatus = providerErr.httpStatus || 0;
            const providerStatus = providerErr.providerStatus || 'UNKNOWN';
            const providerMessage = providerErr.providerMessage || providerErr.message || '';

            // Extract retry-after seconds (Gemini-style message: "retry in 1.97s")
            const retryMatch = providerMessage.match(/retry in ([\d.]+)s/i);
            const retryAfterSeconds = retryMatch ? Math.ceil(parseFloat(retryMatch[1])) : null;

            logger.error('gateway_error', {
                sessionId,
                userId: request.auth.uid,
                provider,
                httpStatus,
                providerStatus,
                providerMessage,
                retryAfterSeconds,
                latencyMs,
            });

            const details = { provider, providerStatus, retryAfterSeconds };
            // Include provider message for BYOM so the client can surface actionable errors
            if (provider !== 'gemini' && providerMessage) details.providerMessage = providerMessage;

            const { code, message } = mapProviderError(httpStatus, { providerMessage, provider, retryAfterSeconds });
            throw new HttpsError(code, message, details);
        }

        const latencyMs = Date.now() - callStart;
        const responseText = gatewayResult.text || 'No response';
        const finishReason = gatewayResult.finishReason || 'UNKNOWN';

        if (finishReason && finishReason !== 'STOP' && finishReason !== 'stop' && finishReason !== 'end_turn') {
            logger.warn('gateway_unusual_finish', {
                sessionId,
                userId: request.auth.uid,
                provider,
                finishReason,
            });
        }

        logger.info('gateway_success', {
            sessionId,
            userId: request.auth.uid,
            provider,
            latencyMs,
            responseLength: responseText.length,
            inputTokens: gatewayResult.inputTokens,
            outputTokens: gatewayResult.outputTokens,
            finishReason,
        });

        // Compute user-attributable token cost server-side.
        // inputTokens = system instruction + user prompt combined.
        // We estimate user prompt tokens from character length (~4 chars/token),
        // then derive system overhead as the remainder.
        // The client uses userPromptTokens + outputTokens as the player's score.
        const userPromptTokens   = Math.ceil(userPrompt.length / 4);
        const systemPromptTokens = Math.max(0, gatewayResult.inputTokens - userPromptTokens);

        // Normalised usageMetadata — same shape as before so the client needs no changes.
        const usageMetadata = {
            promptTokenCount:     gatewayResult.inputTokens,
            candidatesTokenCount: gatewayResult.outputTokens,
            totalTokenCount:      gatewayResult.inputTokens + gatewayResult.outputTokens,
        };

        // Server-side attempt log (Phase 0.3): the client cannot write this
        // collection, so the nightly audit can verify tokens and matches
        // against it. Practice replays (gameDate set) have no session footprint.
        if (day.record && typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 128) {
            await recordServerAttempt({
                sessionId,
                uid: request.auth.uid,
                dateKey,
                record: buildAttemptRecord({
                    responseText,
                    targetWords,
                    userPromptTokens,
                    outputTokens: gatewayResult.outputTokens,
                    ts: Date.now(),
                }),
            });
        }

        return {
            success: true,
            data: {
                responseText,
                usageMetadata,
                userPromptTokens,
                systemPromptTokens,
                provider,
                fullResponse: { text: responseText, finishReason, usageMetadata },
            }
        };

    } catch (error) {
        if (error instanceof HttpsError) {
            throw error; // already structured — pass through as-is
        }

        // Unexpected runtime error (network failure, JSON parse error, etc.)
        logger.error('artyGenerateHaiku_unexpected', {
            error: error.message,
            stack: error.stack,
            sessionId,
            userId: request.auth?.uid,
        });

        throw new HttpsError('internal', 'Unexpected error. Please try again.');
    }
});

/**
 * Generate dictionary haikus for a single target word.
 * Calls Gemini to produce 10 haikus containing the word.
 *
 * @param {string} word - The target word to feature in haikus
 * @param {string} apiKey - Gemini API key
 * @param {string} apiUrl - Gemini API endpoint URL
 * @returns {{ haikus: string[], tokensUsed: number, wordCount: number }}
 */
async function generateDictionaryHaikusForWord(word, apiKey, apiUrl) {
    const systemInstruction = `You are a haiku poet. Your task is to write exactly 10 different haikus.\nEach haiku MUST contain the word "${word}".\nEach haiku must follow the strict 5-7-5 syllable pattern.\nEach haiku should explore a different theme or scene.\nOutput ONLY the haikus, separated by the delimiter "---" on its own line.\nNo numbering, no titles, no commentary.`;

    const requestBody = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ parts: [{ text: `Write 10 haikus containing the word "${word}".` }] }]
    };

    const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(requestBody)
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Gemini API error ${response.status} for word "${word}": ${errText.slice(0, 200)}`);
    }

    const apiResponse = await response.json();
    const rawText = apiResponse.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const tokensUsed = apiResponse.usageMetadata?.totalTokenCount || 0;

    // Parse haikus separated by ---
    const haikus = rawText
        .split(/^---$/m)
        .map(h => h.trim())
        .filter(h => h.length > 0)
        .slice(0, 10);

    // Embeddability: how many haikus successfully integrated the word when explicitly required.
    // This measures haiku-form fit, NOT player difficulty. See docs/areas/AI_EVALUATION.md.
    const embeddabilityCount = haikus.filter(h => h.toLowerCase().includes(word.toLowerCase())).length;

    return { haikus, tokensUsed, embeddabilityCount };
}

/**
 * Generate dictionary haikus for all 3 target words and store in Firestore.
 * Called after generateDailyWords succeeds. Non-fatal — errors are logged only.
 *
 * @param {string[]} targetWords - The 3 target words for the day
 * @param {string} dateKey - Firestore document ID (YYYY-MM-DD)
 * @param {FirebaseFirestore.DocumentReference} docRef - Reference to dailyWords doc
 */
async function generateDictionaryHaikus(targetWords, dateKey, docRef) {
    const apiKey = process.env.GEMINI_API_KEY;
    const apiUrl = defaultEndpointFor('gemini');

    const dictionaryHaikus = {};

    for (const word of targetWords) {
        try {
            const result = await generateDictionaryHaikusForWord(word, apiKey, apiUrl);
            dictionaryHaikus[word] = {
                haikus: result.haikus,
                tokensUsed: result.tokensUsed,
                embeddabilityCount: result.embeddabilityCount,
                generatedAt: FieldValue.serverTimestamp()
            };
            logger.info('Dictionary haikus generated for word', {
                dateKey, word, count: result.haikus.length, wordCount: result.wordCount
            });
        } catch (err) {
            logger.error('Failed to generate dictionary haikus for word', {
                dateKey, word, error: err.message
            });
            // Continue with remaining words
        }
    }

    if (Object.keys(dictionaryHaikus).length > 0) {
        await docRef.update({ dictionaryHaikus });
    }

    return dictionaryHaikus;
}

// ─────────────────────────────────────────────────────────────
// AI Evaluation — v2
// Hypothesis: an LLM improves target word coverage after one
// round of structured feedback (in-context learning signal).
// 4 API calls total: zero-shot generate + evaluate,
//                    one-shot generate + evaluate.
// ─────────────────────────────────────────────────────────────

/**
 * Shared Gemini wrapper used by AI evaluation (dictionary haikus, probes).
 * Delegates to the gateway so the adapter logic is not duplicated.
 * @returns {{ text: string, tokensUsed: number }}
 */
async function callGemini(systemInstruction, userPrompt, apiKey, apiUrl) {
    const result = await routeToProvider('gemini', systemInstruction, userPrompt, {
        endpoint: apiUrl,
        apiKey,
    });
    return {
        text: result.text.trim(),
        tokensUsed: result.inputTokens + result.outputTokens,
    };
}


/**
 * Zero-shot probe: model generates a prompt for all 3 target words with no prior context.
 * 2 API calls: strategy generate + game evaluate.
 *
 * @returns {{ prompt, response, wordsMatched, blacklistHit, tokensUsed }}
 */
async function runZeroShotProbe(targetWords, blacklistWords, gameSystem, apiKey, apiUrl) {
    const stratSystem = buildProbeStrategyInstruction(targetWords, blacklistWords);

    const { text: prompt, tokensUsed: t1 } = await callGemini(
        stratSystem,
        'Write your prompt now.',
        apiKey, apiUrl
    );

    const { text: response, tokensUsed: t2 } = await callGemini(
        gameSystem,
        prompt,
        apiKey, apiUrl
    );

    const responseLower = response.toLowerCase();
    const wordsMatched = targetWords.filter(w => responseLower.includes(w.toLowerCase()));
    const blacklistHit = promptHitsBlacklist(prompt, blacklistWords);

    return { prompt, response, wordsMatched, blacklistHit, tokensUsed: t1 + t2 };
}

/**
 * One-shot probe: model sees the zero-shot result as structured feedback and
 * generates an improved prompt. This delta is the in-context learning signal.
 * 2 API calls: strategy generate + game evaluate.
 *
 * @returns {{ prompt, response, wordsMatched, blacklistHit, tokensUsed, deltaWordsMatched }}
 */
async function runOneShotProbe(targetWords, blacklistWords, gameSystem, zeroShot, apiKey, apiUrl) {
    const stillNeeded = targetWords.filter(w => !zeroShot.wordsMatched.includes(w));

    // If zero-shot already got all words, one-shot is a confirmation run
    const feedbackPrompt = stillNeeded.length === 0
        ? 'You matched all words on the first attempt. Write a more token-efficient prompt that achieves the same result.'
        : `Round 1 result:
Your prompt: "${zeroShot.prompt}"
Arty's haiku: "${zeroShot.response}"
Words matched: ${zeroShot.wordsMatched.length > 0 ? zeroShot.wordsMatched.join(', ') : 'none'}
Words still needed: ${stillNeeded.join(', ')}

Write a new prompt targeting the missing words. The same rules apply — be indirect, avoid forbidden words. Output ONLY the new prompt text.`;

    const stratSystem = buildProbeStrategyInstruction(targetWords, blacklistWords);

    const { text: prompt, tokensUsed: t1 } = await callGemini(stratSystem, feedbackPrompt, apiKey, apiUrl);
    const { text: response, tokensUsed: t2 } = await callGemini(gameSystem, prompt, apiKey, apiUrl);

    const responseLower = response.toLowerCase();
    const wordsMatched = targetWords.filter(w => responseLower.includes(w.toLowerCase()));
    const blacklistHit = promptHitsBlacklist(prompt, blacklistWords);

    // Cumulative matched across both probes
    const allMatched = [...new Set([...zeroShot.wordsMatched, ...wordsMatched])];
    const deltaWordsMatched = wordsMatched.filter(w => !zeroShot.wordsMatched.includes(w)).length;

    return { prompt, response, wordsMatched, blacklistHit, tokensUsed: t1 + t2, deltaWordsMatched, allMatched };
}

/**
 * Orchestrate zero-shot → one-shot evaluation, derive word difficulty,
 * and write aiEvaluation to Firestore. Non-fatal — errors caught by caller.
 *
 * @param {Object} dictionaryHaikus - already-generated dict data for embeddability scores
 * @param {Object|null} [evocability] - per-word evocability probe results
 */
async function runAIEvaluation(targetWords, blacklistWords, dateKey, docRef, apiKey, apiUrl, dictionaryHaikus, evocability = null) {
    const gameSystem = buildSystemInstruction(targetWords, blacklistWords);
    const model = (apiUrl.match(/models\/([^:]+)/) || [])[1] || 'unknown';

    // Sequential: zero-shot then one-shot (one-shot depends on zero-shot result)
    const zeroShot = await runZeroShotProbe(targetWords, blacklistWords, gameSystem, apiKey, apiUrl);
    const oneShot  = await runOneShotProbe(targetWords, blacklistWords, gameSystem, zeroShot, apiKey, apiUrl);

    const wordDifficulty = deriveWordDifficulty(targetWords, zeroShot, oneShot, dictionaryHaikus, evocability);
    const converged = oneShot.allMatched.length === targetWords.length;
    const hardestWord = targetWords.find(w => wordDifficulty[w]?.difficulty === 'high') || null;

    const aiEvaluation = {
        model,
        generatedAt: FieldValue.serverTimestamp(),
        wordDifficulty,
        zeroShot,
        oneShot,
        summary: {
            zeroShotScore:      zeroShot.wordsMatched.length,
            oneShotScore:       oneShot.allMatched.length,
            improvementDelta:   oneShot.deltaWordsMatched,
            totalTokens:        zeroShot.tokensUsed + oneShot.tokensUsed,
            converged,
            hardestWord,
        }
    };

    // Probes go to a client-inaccessible doc first, so the public doc never
    // advertises a Training Log that cannot be fetched.
    const {publicPart, reveal} = splitAiEvaluation(aiEvaluation);
    await db.collection('dailyReveals').doc(dateKey).set(reveal);
    await docRef.update({ aiEvaluation: publicPart });

    logger.info('AI evaluation stored', {
        dateKey,
        model,
        zeroShotScore: aiEvaluation.summary.zeroShotScore,
        oneShotScore:  aiEvaluation.summary.oneShotScore,
        delta:         aiEvaluation.summary.improvementDelta,
        converged,
        totalTokens:   aiEvaluation.summary.totalTokens,
    });
}

/**
 * Evocability probe for one word: 10 haikus about its category without naming it.
 * Accidental inclusions (evocabilityCount) are the true-difficulty signal.
 * 1 API call per word.
 */
async function generateEvocabilityForWord(word, category, apiKey, apiUrl) {
    const systemInstruction = buildEvocabilityInstruction(word, category);
    const { text, tokensUsed } = await callGemini(
        systemInstruction,
        `Write 10 haikus about "${category}". Do not use the word "${word}".`,
        apiKey,
        apiUrl
    );

    const haikus = text
        .split(/^---$/m)
        .map((h) => h.trim())
        .filter((h) => h.length > 0)
        .slice(0, 10);

    const evocabilityCount = countEvocabilityHits(haikus, word);
    return { haikus, tokensUsed, evocabilityCount, category };
}

/**
 * Run evocability probes for all target words (3 API calls).
 * Non-fatal per word — continues on individual failures.
 * Stores `evocability` map on the dailyWords doc.
 *
 * @returns {Record<string, { haikus, tokensUsed, evocabilityCount, category }>}
 */
async function generateEvocabilityProbes(targetWords, categories, dateKey, docRef, apiKey, apiUrl) {
    const evocability = {};

    for (let i = 0; i < targetWords.length; i++) {
        const word = targetWords[i];
        const category = categories[i] || 'nature';
        try {
            const result = await generateEvocabilityForWord(word, category, apiKey, apiUrl);
            evocability[word] = {
                haikus: result.haikus,
                tokensUsed: result.tokensUsed,
                evocabilityCount: result.evocabilityCount,
                category: result.category,
                generatedAt: FieldValue.serverTimestamp(),
            };
            logger.info('Evocability probe generated', {
                dateKey, word, category, evocabilityCount: result.evocabilityCount,
            });
        } catch (err) {
            logger.error('Evocability probe failed for word (non-fatal)', {
                dateKey, word, category, error: err.message,
            });
        }
    }

    if (Object.keys(evocability).length > 0) {
        await docRef.update({ evocability });
    }

    return evocability;
}

/**
 * Core word generation logic shared by the scheduled and force-update functions.
 * Generates target/blacklist words, writes to Firestore, then runs dictionary
 * haiku generation and AI evaluation concurrently.
 *
 * @param {string} dateKey - YYYY-MM-DD
 */
async function generateWordsForDate(dateKey) {
    const seed = parseInt(dateKey.replace(/-/g, ''));

    const seededRandom = (s) => {
        let state = s;
        return () => {
            state = (state * 1664525 + 1013904223) % 4294967296;
            return state / 4294967296;
        };
    };

    const random = seededRandom(seed);

    const shuffleArray = (array, rng) => {
        const arr = [...array];
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    };

    const categories = Object.keys(wordPools);
    const selectedCategories = shuffleArray(categories, random).slice(0, 3);
    const targetWords = selectedCategories.map(category => {
        const words = wordPools[category];
        return words[Math.floor(random() * words.length)];
    });

    const allWords = Object.values(wordPools).flat();
    const availableWords = allWords.filter(w => !targetWords.includes(w));
    const blacklistCount = 5 + Math.floor(random() * 3);
    const blacklistWords = shuffleArray(availableWords, random).slice(0, blacklistCount);

    const docRef = db.collection('dailyWords').doc(dateKey);
    await docRef.set({
        date: dateKey,
        seed,
        targetWords,
        targetCategories: selectedCategories,
        blacklistWords,
        createdAt: FieldValue.serverTimestamp(),
        version: '1.0',
        wordPoolVersion: '1.0'
    });

    logger.info('Daily words generated successfully', { dateKey, targetWords, blacklistWords, seed });

    const apiKey = process.env.GEMINI_API_KEY;
    const apiUrl = defaultEndpointFor('gemini');

    // Step 1: dictionary haikus first — embeddability scores feed into evaluation.
    let dictionaryHaikus = {};
    try {
        dictionaryHaikus = await generateDictionaryHaikus(targetWords, dateKey, docRef);
        logger.info('Dictionary haikus stored', { dateKey });
    } catch (e) {
        logger.error('Dictionary haiku generation failed (non-fatal)', { error: e.message });
    }

    // Step 2: evocability probes (3 API calls) — category haikus without the word.
    // True-difficulty signal deferred from v2 design; non-fatal like dictionary haikus.
    let evocability = {};
    try {
        evocability = await generateEvocabilityProbes(
            targetWords, selectedCategories, dateKey, docRef, apiKey, apiUrl
        );
        logger.info('Evocability probes stored', { dateKey, words: Object.keys(evocability) });
    } catch (e) {
        logger.error('Evocability probes failed (non-fatal)', { error: e.message });
    }

    // Step 3: zero-shot + one-shot probes (4 API calls). Budget: 3 + 3 + 4 = 10/night.
    try {
        await runAIEvaluation(
            targetWords, blacklistWords, dateKey, docRef, apiKey, apiUrl,
            dictionaryHaikus, evocability
        );
    } catch (e) {
        logger.error('AI evaluation failed (non-fatal)', { error: e.message });
    }

    return { dateKey, targetWords, blacklistWords };
}

/**
 * Generate daily words and store in Firestore
 *
 * Scheduled function that runs daily at 00:00 UTC
 * to generate consistent target and blacklist words for all users.
 */
export const generateDailyWords = onSchedule({
    schedule: '0 0 * * *',
    timeZone: 'UTC',
    memory: '256MiB',
    timeoutSeconds: 120
}, async (event) => {
    const dateKey = new Date().toISOString().split('T')[0];
    logger.info('Generating daily words', { dateKey });

    const doc = await db.collection('dailyWords').doc(dateKey).get();
    if (doc.exists) {
        logger.info('Daily words already exist', { dateKey });
        return;
    }

    try {
        await generateWordsForDate(dateKey);
    } catch (error) {
        logger.error('Error generating daily words', { error: error.message, stack: error.stack });
        throw error;
    }
});

/**
 * Force-regenerate daily words for a given date (defaults to today).
 * Overwrites any existing Firestore doc, re-runs dictionary haiku generation
 * and AI evaluation. Restricted to admin users.
 *
 * Request data:
 *   { date?: 'YYYY-MM-DD' }  — omit to use today's UTC date
 *
 * Returns:
 *   { dateKey, targetWords, blacklistWords }
 */
export const forceUpdateDailyWords = onCall({
    maxInstances: 1,
    timeoutSeconds: 300,
    memory: '512MiB',
    cors: true
}, async (request) => {
    if (!request.auth) {
        throw new HttpsError('unauthenticated', 'Must be authenticated');
    }

    // Restrict to admin users only
    const adminDoc = await db.collection('users').doc(request.auth.uid).get();
    if (!adminDoc.exists || adminDoc.data()?.role !== 'admin') {
        throw new HttpsError('permission-denied', 'Admin access required');
    }

    const dateKey = request.data?.date || new Date().toISOString().split('T')[0];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        throw new HttpsError('invalid-argument', 'date must be YYYY-MM-DD');
    }

    logger.info('forceUpdateDailyWords called', { uid: request.auth.uid, dateKey });

    try {
        const result = await generateWordsForDate(dateKey);
        return { success: true, ...result };
    } catch (error) {
        logger.error('forceUpdateDailyWords failed', { error: error.message, stack: error.stack });
        throw new HttpsError('internal', `Failed to generate words: ${error.message}`);
    }
});

/**
 * Nightly score audit for the previous UTC day.
 *
 * Recomputes attempts / totalTokens / efficiencyScore / isWin / result from
 * attemptsData (server-authoritative). Writes only when something is wrong,
 * and stamps scoreAudited: true so audited docs are visible.
 *
 * Decision (2026-07-19): scheduled sweep, not onWrite — cheaper/simpler;
 * accepted trade-off: a tampered score can sit on the leaderboard until ~00:30 UTC.
 *
 * Runs at 00:30 UTC, after generateDailyWords (00:00 UTC).
 */
/**
 * Hand out a day's probe prompts once the caller's game is over.
 * Limit: sessions are client-written, so this stops casual peeking, not a
 * player who completes a throwaway session first.
 */
export const getTrainingLog = onCall({maxInstances: 10, timeoutSeconds: 15, memory: '256MiB', cors: true}, async (request) => {
    if (!request.auth) {
        throw new HttpsError('unauthenticated', 'Must be authenticated');
    }
    const {date, sessionId} = request.data ?? {};
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new HttpsError('invalid-argument', 'date must be YYYY-MM-DD');
    }
    let session = null;
    if (typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 128 && !sessionId.includes('/')) {
        const snap = await db.collection('sessions').doc(sessionId).get();
        session = snap.exists ? snap.data() : null;
    }
    const todayKey = new Date().toISOString().split('T')[0];
    if (!canRevealTrainingLog({date, todayKey, uid: request.auth.uid, session})) {
        throw new HttpsError('permission-denied', 'Finish the game to see the Training Log');
    }
    const revealDoc = await db.collection('dailyReveals').doc(date).get();
    if (revealDoc.exists) return {reveal: revealDoc.data()};
    // Days evaluated before the split still carry the probes on dailyWords.
    const legacy = (await db.collection('dailyWords').doc(date).get()).data()?.aiEvaluation;
    return {reveal: legacy?.zeroShot ? {zeroShot: legacy.zeroShot, oneShot: legacy.oneShot} : null};
});

export const auditDailySessions = onSchedule({
    schedule: '30 0 * * *',
    timeZone: 'UTC',
    memory: '256MiB',
    timeoutSeconds: 300
}, async () => {
    const dateKeys = auditSweepDates(new Date());

    logger.info('auditDailySessions starting', { dateKeys });

    const snapshot = await db.collection('sessions')
        .where('gameDate', 'in', dateKeys)
        .get();

    let scanned = 0;
    let corrected = 0;
    let skipped = 0;
    const BATCH_SIZE = 400;
    let batch = db.batch();
    let batchCount = 0;

    // Sessions from SERVER_LOG_START_DATE on must carry a server attempt log.
    // Unset = never required, so deploying before setting it cannot void
    // legitimate pre-cutover wins.
    const startDate = process.env.SERVER_LOG_START_DATE;

    const logRefs = snapshot.docs.map((d) => db.collection('sessionAttempts').doc(d.id));
    const logSnaps = logRefs.length > 0 ? await db.getAll(...logRefs) : [];
    const serverLogs = new Map(logSnaps.map((l) => [l.id, l.exists ? l.data() : null]));

    for (const docSnap of snapshot.docs) {
        scanned++;
        const sessionDoc = docSnap.data();
        const requireServerLog = !!startDate && sessionDoc.gameDate >= startDate;
        const log = serverLogs.get(docSnap.id);
        // The log belongs to its owner; ignore one written under another uid.
        const serverAttempts = log && log.userId === sessionDoc.userId && Array.isArray(log.attempts)
            ? log.attempts
            : null;
        const { corrections, reasons } = auditSession(sessionDoc, { serverAttempts, requireServerLog });
        if (!corrections) {
            skipped++;
            continue;
        }

        batch.update(docSnap.ref, {
            ...corrections,
            auditedAt: FieldValue.serverTimestamp(),
        });
        batchCount++;
        corrected++;

        logger.info('session corrected', {
            sessionId: docSnap.id,
            reasons,
            corrections,
        });

        if (batchCount >= BATCH_SIZE) {
            await batch.commit();
            batch = db.batch();
            batchCount = 0;
        }
    }

    if (batchCount > 0) {
        await batch.commit();
    }

    logger.info('auditDailySessions complete', { dateKeys, scanned, corrected, skipped });
});
