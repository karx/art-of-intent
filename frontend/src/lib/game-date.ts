/**
 * Which day a game belongs to — pure helpers over UTC YYYY-MM-DD keys.
 * A game is dated by the words it was started with, never by the wall clock at
 * the moment it is saved, shared or counted: tabs cross midnight.
 */

export function utcDateKey(now: Date): string {
	return now.toISOString().split('T')[0];
}

export function gameDay(currentDate: string | null, now: Date): string {
	return currentDate ?? utcDateKey(now);
}

/**
 * Date fields for the haiku callable. `gameDate` means practice (archive,
 * unranked); `liveDate` means a ranked game that must keep its own words.
 */
export function attemptDayParams(
	practice: boolean,
	currentDate: string | null,
): { gameDate?: string; liveDate?: string } {
	if (!currentDate) return {};
	return practice ? { gameDate: currentDate } : { liveDate: currentDate };
}
