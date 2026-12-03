/**
 * Daily Haiku Wall — shapes public session docs into a gallery of the
 * day's winning haikus. Deliberately excludes player prompts: prompts can
 * be personal; Arty's haikus are the communal artifact.
 */

export interface WallAttempt {
	response: string;
	foundWords: string[];
	isViolation?: boolean;
}

export interface WallSession {
	displayName?: string;
	userName?: string;
	attemptsData?: WallAttempt[];
	attempts?: number;
	efficiencyScore?: number | null;
	cheated?: boolean;
}

export interface WallEntry {
	displayName: string;
	haiku: string;
	foundWords: string[];
	attempts: number;
	score: number | null;
	cheated: boolean;
}

const LINK_RE = /(https?:|www\.|\b[\w-]+\.(com|net|org|io|app|xyz|ru|in)\b)/i;

/** Session text is client-written, so only haiku-shaped, link-free text reaches the wall. */
export function isHaikuText(text: string): boolean {
	return text.length <= 200 && text.trim().split('\n').length <= 5 && !LINK_RE.test(text);
}

/** Best honest-attempt haiku per session, most efficient first, cheat runs last. */
export function buildWallEntries(sessions: WallSession[], max = 20): WallEntry[] {
	const entries: WallEntry[] = [];
	for (const s of sessions) {
		const featured = (s.attemptsData ?? [])
			.filter((a) => !a.isViolation && (a.foundWords?.length ?? 0) > 0 && a.response && isHaikuText(a.response))
			.reduce<WallAttempt | null>(
				(best, a) => (!best || a.foundWords.length > best.foundWords.length ? a : best),
				null,
			);
		if (!featured) continue;
		entries.push({
			displayName: s.displayName ?? s.userName ?? 'Anonymous',
			haiku: featured.response,
			foundWords: featured.foundWords,
			attempts: s.attempts ?? 0,
			score: s.efficiencyScore ?? null,
			cheated: s.cheated === true,
		});
	}
	entries.sort((a, b) => {
		if (a.cheated !== b.cheated) return a.cheated ? 1 : -1;
		if (a.score === null) return b.score === null ? 0 : 1;
		if (b.score === null) return -1;
		return a.score - b.score;
	});
	return entries.slice(0, max);
}

/** The wall date asked for in the URL; anything but a real, non-future day means today. */
export function wallDate(param: string | null, todayKey: string): string {
	if (!param || !/^\d{4}-\d{2}-\d{2}$/.test(param) || param > todayKey) return todayKey;
	const parsed = new Date(`${param}T00:00:00Z`);
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(param) ? param : todayKey;
}

/** Link from a finished game to the wall that will include it. */
export function wallLink(gameDay: string, todayKey: string): { href: string; label: string } {
	return gameDay === todayKey
		? { href: '/wall', label: "See today's haiku wall" }
		: { href: `/wall?date=${gameDay}`, label: `See the ${gameDay} haiku wall` };
}
