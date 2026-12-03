/**
 * Nightly enrichment orchestration — pure; Firestore and Gemini are injected.
 *
 * Each step leaves a marker ('done' | 'failed') on the dailyWords doc, so a
 * later run can finish a partial night without re-choosing words that players
 * may already be using.
 */

const STEPS = ['dictionary', 'evocability', 'evaluation'];
const FIELD = { dictionary: 'dictionaryHaikus', evocability: 'evocability', evaluation: 'aiEvaluation' };

export function pendingSteps(doc) {
    return STEPS.filter((step) => {
        // Docs written before markers existed: the field's presence is all we have.
        if (!doc.enrichment) return doc[FIELD[step]] === undefined;
        return doc.enrichment[step] !== 'done';
    });
}

/** Run one independent call per word, together; a failure costs only its word. */
export async function mapWords(words, fn, onError) {
    const entries = await Promise.all(words.map(async (word, i) => {
        try {
            return [word, await fn(word, i)];
        } catch (err) {
            onError(word, err);
            return null;
        }
    }));
    return Object.fromEntries(entries.filter(Boolean));
}

/**
 * @param {object} args
 * @param {object} args.doc - current dailyWords data
 * @param {{ dictionary: Function, evocability: Function, evaluation: Function }} args.runners
 * @param {(step: string, status: 'done'|'failed') => Promise<void>} args.mark
 * @param {(step: string, err: Error) => void} args.report
 */
export async function runEnrichment({ doc, runners, mark, report }) {
    const pending = new Set(pendingSteps(doc));

    async function attempt(step, inputs) {
        try {
            const result = await runners[step](inputs);
            // A group in which every word failed has not completed.
            if (typeof result === 'object' && result !== null && Object.keys(result).length === 0) {
                throw new Error('step produced no results');
            }
            await mark(step, 'done');
            return result;
        } catch (err) {
            report(step, err);
            await mark(step, 'failed');
            return undefined;
        }
    }

    // The two probe groups are independent; evaluation reads both.
    const group = (step) => (pending.has(step) ? attempt(step) : Promise.resolve(doc[FIELD[step]]));
    const [dictionaryHaikus, evocability] = await Promise.all([group('dictionary'), group('evocability')]);

    if (pending.has('evaluation')) {
        await attempt('evaluation', {
            dictionaryHaikus: dictionaryHaikus ?? {},
            evocability: evocability ?? {},
        });
    }
}
