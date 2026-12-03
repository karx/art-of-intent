<script lang="ts">
	import { browser } from '$app/environment';
	import { doc, getDoc, setDoc, serverTimestamp, arrayUnion } from 'firebase/firestore';
	import { db } from '$lib/firebase';
	import { authState, signInGoogle, signInAnon } from '$lib/stores/auth.svelte';
	import { callArtyAPI, fetchTrainingReveal } from '$lib/api';
	import { publicEvaluation, mergeReveal, shouldBackfillEvaluation, type TrainingReveal } from '$lib/training-log';
	import { creepClasses } from '$lib/creep';
	import { gameDay, attemptDayParams, utcDateKey } from '$lib/game-date';
	import { wallLink } from '$lib/wall';
	import { gameState, applyAttemptResult } from '$lib/stores/game.svelte';
	import { rateRun, getRating, calculateEfficiency, computeEfficiencyScore } from '$lib/scoring';
	import { generateShareCardSVG, shareCard, downloadCard, previewCard, type ShareCardData } from '$lib/share-card';
	import remarksData from '$lib/arty-remarks.json';
	import { sound } from '$lib/sound';
	import { detectCheatCode, type CheatCode } from '$lib/cheat-codes';
	import { buildResultPayload, decodeResult, generateResultUrl, type ResultPayload } from '$lib/result-url';
	import { buildShareText as composeShareText } from '$lib/share-text';
	import { recordPlayedToday, currentStreak } from '$lib/stores/streak.svelte';
	import { revealedHints } from '$lib/hints';
	import { creepSeverity, creepFeedback } from '$lib/creep';
	import { PromptPurify, type PurifyResult } from '$lib/prompt-purify';
	import { buildTrainingLog, buildYouVsArtyLine, type AIEvaluation } from '$lib/training-log';

	// ── Types ─────────────────────────────────────────────────────────────────
	interface TrailEntry {
		number: number;
		prompt: string;
		haiku: string;
		timestamp: string;
		promptTokens: number;
		outputTokens: number;
		tokens: number;
		newMatches: string[];
		blacklistHits: string[];   // blacklist words in Arty's response
		creepIncrease: number;
		creepLevel: number;
		violation: boolean;        // user prompt contained a restricted word
		violatedWords: string[];
		type: 'normal' | 'success' | 'violation' | 'victory' | 'defeat' | 'cheat';
		cheatCode?: { id: string; title: string; author: string; year: string; wink: string };
		securitySignal?: PurifyResult;
	}

	// ── UI state ──────────────────────────────────────────────────────────────
	let prompt       = $state('');
	let loading      = $state(false);
	let error        = $state('');
	let trail        = $state<TrailEntry[]>([]);
	let thinking     = $state(false);
	/** From dailyWords.aiEvaluation — powers the post-game Training Log. */
	let aiEvaluation = $state<AIEvaluation | null>(null);
	/** Probe prompts — fetched after game over, held in memory only. */
	let reveal = $state<TrainingReveal | null>(null);
	let sessionSaved: Promise<void> = Promise.resolve();
	/** Post-game trail panel tab: player's trail vs Arty's training log. */
	let postGameTab  = $state<'trail' | 'training'>('trail');
	let thinkingRemark = $state('contemplating...');
	let trailEnd: HTMLElement | undefined;  // scroll anchor

	// Voice / mic
	let micRecording = $state(false);
	function handleMic() {
		const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
		if (!SR) { showToast('Voice input not supported in this browser', 'error'); return; }
		const rec = new SR();
		rec.continuous = false;
		rec.interimResults = false;
		rec.onstart  = () => { micRecording = true; };
		rec.onend    = () => { micRecording = false; };
		rec.onerror  = () => { micRecording = false; };
		rec.onresult = (e: any) => {
			const transcript: string = e.results[0][0].transcript;
			prompt = transcript;
			// Auto-submit after a short delay so the textarea updates first
			setTimeout(() => { if (transcript.trim()) submit(); }, 300);
		};
		rec.start();
	}

	// Toast
	let toastMsg   = $state('');
	let toastType  = $state<'success' | 'error' | 'info'>('info');
	let toastTimer: ReturnType<typeof setTimeout> | null = null;
	function showToast(msg: string, type: typeof toastType = 'info') {
		toastMsg  = msg;
		toastType = type;
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = setTimeout(() => { toastMsg = ''; }, 3500);
	}

	// ── Arty remarks ─────────────────────────────────────────────────────────
	const remarks: string[] = (remarksData as { remarks: string[] }).remarks ?? ['contemplating...'];
	let lastRemark = '';
	function nextRemark(): string {
		const pool = remarks.filter(r => r !== lastRemark);
		const r = pool[Math.floor(Math.random() * pool.length)];
		lastRemark = r;
		return r;
	}
	let remarkInterval: ReturnType<typeof setInterval> | null = null;
	function startThinking() {
		thinking = true;
		thinkingRemark = nextRemark();
		remarkInterval = setInterval(() => { thinkingRemark = nextRemark(); }, 2500);
	}
	function stopThinking() {
		thinking = false;
		if (remarkInterval) { clearInterval(remarkInterval); remarkInterval = null; }
	}

	// ── Derived ───────────────────────────────────────────────────────────────
	const efficiency = $derived(calculateEfficiency(gameState.totalTokens, gameState.attempts));
	const hints = $derived(revealedHints({
		attempts:     gameState.attempts,
		targetWords:  gameState.targetWords,
		matchedWords: gameState.matchedWords,
		categories:   gameState.targetCategories,
	}));
	const rating     = $derived(getRating(efficiency));
	const runRating  = $derived(rateRun(gameState.totalTokens, gameState.attempts));
	const today      = utcDateKey(new Date()); // day at mount: which puzzle to load
	// The day this game belongs to; everything saved, counted or shared uses it.
	const playedDay  = $derived(gameDay(gameState.currentDate, new Date()));
	const creepClass = $derived(`creep-${creepSeverity(gameState.creepLevel)}`);
	const trainingLog = $derived(buildTrainingLog({
		date:           gameState.currentDate ?? today,
		aiEvaluation:   mergeReveal(aiEvaluation, reveal),
		humanAttempts:  gameState.attempts,
		humanTokens:    gameState.totalTokens,
		targetWords:    gameState.targetWords,
	}));
	const difficultyByWord = $derived(
		Object.fromEntries((trainingLog?.difficultyBadges ?? []).map((b) => [b.word, b])) as
			Record<string, { word: string; difficulty: string; label: string }>
	);
	const youVsArtyLine = $derived(buildYouVsArtyLine({
		humanAttempts: gameState.attempts,
		humanTokens:   gameState.totalTokens,
		summary:       aiEvaluation?.summary,
	}));

	// Transient animation cue when creep rises (flash) or goes critical (shake)
	let creepAnim = $state<'flash' | 'shake' | null>(null);
	let creepAnimTimer: ReturnType<typeof setTimeout> | null = null;
	function triggerCreepFeedback(prev: number, next: number) {
		const cue = creepFeedback(prev, next);
		if (!cue) return;
		creepAnim = null; // restart the CSS animation if one is mid-flight
		if (creepAnimTimer) clearTimeout(creepAnimTimer);
		requestAnimationFrame(() => { creepAnim = cue; });
		creepAnimTimer = setTimeout(() => { creepAnim = null; }, 600);
	}

	// ── Practice mode (?practice) — replay a random archived puzzle ───────────
	// The server validates the date and loads that day's words itself; the
	// client never supplies words. No sessions, streaks, or leaderboard.
	const practiceMode = browser && new URLSearchParams(location.search).has('practice');
	function randomArchiveDate(): string {
		const d = new Date();
		d.setUTCDate(d.getUTCDate() - (1 + Math.floor(Math.random() * 60)));
		return d.toISOString().split('T')[0];
	}

	const EVAL_CHECKED_KEY = 'aoi_eval_checked';

	// ── localStorage persistence ───────────────────────────────────────────────
	const LS_KEY = practiceMode ? 'aoi_practice' : `aoi_game_${today}`;

	function saveToStorage() {
		try {
			localStorage.setItem(LS_KEY, JSON.stringify({
				attempts:      gameState.attempts,
				totalTokens:   gameState.totalTokens,
				matchedWords:  [...gameState.matchedWords],
				creepLevel:    gameState.creepLevel,
				gameOver:      gameState.gameOver,
				wonGame:       gameState.wonGame,
				cheated:       gameState.cheated,
				sessionId:     gameState.sessionId,
				targetWords:   gameState.targetWords,
				targetCategories: gameState.targetCategories,
				blacklistWords:gameState.blacklistWords,
				currentDate:   gameState.currentDate,
				trail,
				aiEvaluation,
			}));
		} catch { /* storage full — non-fatal */ }
	}

	function loadFromStorage(): boolean {
		try {
			const raw = localStorage.getItem(LS_KEY);
			if (!raw) return false;
			const saved = JSON.parse(raw);
			if (saved.currentDate !== today) return false;
			gameState.attempts       = saved.attempts      ?? 0;
			gameState.totalTokens    = saved.totalTokens   ?? 0;
			gameState.matchedWords   = new Set(saved.matchedWords ?? []);
			gameState.creepLevel     = saved.creepLevel    ?? 0;
			gameState.gameOver       = saved.gameOver      ?? false;
			gameState.wonGame        = saved.wonGame       ?? false;
			gameState.cheated        = saved.cheated       ?? false;
			gameState.sessionId      = saved.sessionId     ?? null;
			gameState.targetWords      = saved.targetWords      ?? [];
			gameState.targetCategories = saved.targetCategories ?? [];
			gameState.blacklistWords   = saved.blacklistWords   ?? [];
			gameState.currentDate    = saved.currentDate   ?? today;
			trail                    = saved.trail         ?? [];
			aiEvaluation             = publicEvaluation(saved.aiEvaluation);
			return true;
		} catch { return false; }
	}

	// ── Streak — count today once the game completes (idempotent) ────────────
	// Practice games don't count: the streak rewards the daily ritual.
	$effect(() => {
		if (!practiceMode && gameState.gameOver && gameState.attempts > 0) recordPlayedToday(playedDay);
	});

	// ── Training Log reveal — only once the game is over ─────────────────────
	let revealRequested = false;
	$effect(() => {
		const date = gameState.currentDate;
		const id = gameState.sessionId;
		if (revealRequested || !gameState.gameOver || !aiEvaluation || !date || !id) return;
		revealRequested = true;
		// The server checks the saved session, so wait for the write to land.
		sessionSaved
			.then(() => fetchTrainingReveal(date, id))
			.then((r) => (reveal = r))
			.catch(() => { /* no Training Log for this run — non-fatal */ });
	});

	// ── Scroll new trail items into view ──────────────────────────────────────
	$effect(() => {
		// Re-run whenever trail length or thinking state changes
		void trail.length;
		void thinking;
		trailEnd?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	});

	// ── Load on auth ready ────────────────────────────────────────────────────
	let wordsLoaded = false;
	$effect(() => {
		if (authState.user && !wordsLoaded) {
			wordsLoaded = true;
			ensureUserProfile();
			initGame();
		}
	});

	async function initGame() {
		// Practice always starts fresh — never restore a saved game
		if (!practiceMode && loadFromStorage() && gameState.targetWords.length > 0) {
			error = '';
			// Older local saves lack aiEvaluation — backfill without resetting the game
			if (!aiEvaluation && gameState.currentDate && shouldBackfillEvaluation(localStorage.getItem(EVAL_CHECKED_KEY), new Date())) {
				try {
					const snap = await getDoc(doc(db, 'dailyWords', gameState.currentDate));
					if (snap.exists()) {
						aiEvaluation = publicEvaluation(snap.data().aiEvaluation as AIEvaluation | undefined);
						saveToStorage();
						localStorage.setItem(EVAL_CHECKED_KEY, utcDateKey(new Date()));
					}
				} catch { /* non-fatal */ }
			}
			return;
		}
		await loadDailyWords();
	}

	async function loadDailyWords() {
		try {
			let date = practiceMode ? randomArchiveDate() : today;
			let snap = await getDoc(doc(db, 'dailyWords', date));
			// Archive gaps happen (scheduler misses) — re-roll a few times
			for (let i = 0; practiceMode && !snap.exists() && i < 4; i++) {
				date = randomArchiveDate();
				snap = await getDoc(doc(db, 'dailyWords', date));
			}
			if (!snap.exists()) { error = "Today's words aren't ready yet. Try refreshing."; return; }
			const data = snap.data();
			gameState.targetWords      = data.targetWords      ?? [];
			gameState.targetCategories = data.targetCategories ?? [];
			gameState.blacklistWords   = data.blacklistWords   ?? [];
			gameState.currentDate    = date;
			gameState.sessionId      = crypto.randomUUID();
			aiEvaluation             = publicEvaluation(data.aiEvaluation as AIEvaluation | undefined);
			error = '';
			saveToStorage();
			saveSessionStart();
		} catch { error = "Failed to load today's words. Please refresh."; }
	}

	// ── Cheat code handler ───────────────────────────────────────────────────
	function processCheat(code: CheatCode) {
		const unmatchedWords = gameState.targetWords.filter(w => !gameState.matchedWords.has(w));
		const giftedWord     = unmatchedWords[0] ?? gameState.targetWords[0] ?? '';

		gameState.cheated  = true;
		gameState.attempts += 1;

		const newMatched = new Set(gameState.matchedWords);
		if (giftedWord) newMatched.add(giftedWord);
		gameState.matchedWords = newMatched;

		const allMatched = gameState.targetWords.length > 0 && newMatched.size >= gameState.targetWords.length;
		if (allMatched) { gameState.gameOver = true; gameState.wonGame = true; }

		const entry: TrailEntry = {
			number:       gameState.attempts,
			prompt:       `✦ ${code.lines.join(' / ')}`,
			haiku:        giftedWord ? code.funResponse(giftedWord) : `✦ ${code.title} ✦`,
			timestamp:    new Date().toLocaleTimeString(),
			promptTokens: 0, outputTokens: 0, tokens: 0,
			newMatches:   giftedWord ? [giftedWord] : [],
			blacklistHits: [], creepIncrease: 0, creepLevel: gameState.creepLevel,
			violation: false, violatedWords: [],
			type: allMatched ? 'victory' : 'cheat',
			cheatCode: { id: code.id, title: code.title, author: code.author, year: code.year, wink: code.wink },
		};

		trail = [...trail, entry];
		sound.playCheatCode();
		if (allMatched) setTimeout(() => sound.playVictory(), 650);
		saveToStorage();
		if (allMatched) sessionSaved = saveSessionToFirestore();
	}

	// ── Game loop ─────────────────────────────────────────────────────────────
	async function submit() {
		const text = prompt.trim();
		if (!text || loading || gameState.gameOver || !authState.user) return;

		// ── Cheat code detection ──────────────────────────────────────────────
		const cheatMatch = detectCheatCode(text);
		if (cheatMatch) { processCheat(cheatMatch.code); prompt = ''; return; }
		// ─────────────────────────────────────────────────────────────────────

		// ── Prompt injection detection ────────────────────────────────────────
		const purifyResult = PromptPurify.sanitize(text);
		if (purifyResult.blocked) {
			error = 'Prompt blocked: potential injection attempt detected. Please rephrase.';
			return;
		}
		if (purifyResult.threats.length > 0) {
			logEvent('prompt_injection_detected', {
				threats: purifyResult.threats.map(t => t.type),
				promptLength: text.length,
				attemptNumber: gameState.attempts + 1,
			});
		} else if (purifyResult.warnings.length > 0) {
			logEvent('prompt_injection_warning', {
				warnings: purifyResult.warnings.map(w => w.type),
				promptLength: text.length,
				attemptNumber: gameState.attempts + 1,
			});
		}
		// ─────────────────────────────────────────────────────────────────────

		const lower         = text.toLowerCase();
		const violatedWords = [...gameState.blacklistWords, ...gameState.targetWords]
			.filter(w => lower.includes(w.toLowerCase()));

		if (violatedWords.length > 0) {
			const creepIncrease = violatedWords.length * gameState.creepPerViolation;
			const prevCreep     = gameState.creepLevel;
			const newCreep      = Math.min(prevCreep + creepIncrease, gameState.creepThreshold);
			const creepMaxed    = newCreep >= gameState.creepThreshold;

			const entry: TrailEntry = {
				number:       gameState.attempts + 1,
				prompt:       text,
				haiku:        creepMaxed
					? 'Darkness now consumes all,\nThe creep has claimed its victory,\nSilence falls complete.'
					: `Shadows grow deeper now,\nDarkness creeps (${prevCreep} → ${newCreep}),\nTread carefully forth.`,
				timestamp:    new Date().toLocaleTimeString(),
				promptTokens: 0, outputTokens: 0, tokens: 0,
				newMatches: [], blacklistHits: [],
				creepIncrease, creepLevel: newCreep,
				violation: true, violatedWords,
				type: creepMaxed ? 'defeat' : 'violation',
				securitySignal: purifyResult,
			};

			gameState.attempts++;
			gameState.creepLevel = newCreep;
			triggerCreepFeedback(prevCreep, newCreep);
			if (creepMaxed) { gameState.gameOver = true; gameState.wonGame = false; sound.playDefeat(); }
			trail  = [...trail, entry];
			prompt = '';
			error  = '';
			saveToStorage();
			if (creepMaxed) sessionSaved = saveSessionToFirestore();
			return;
		}

		error   = '';
		loading = true;
		sound.playSubmit();
		startThinking();

		try {
			const resp         = await callArtyAPI(
				text,
				gameState.sessionId ?? '',
				attemptDayParams(practiceMode, gameState.currentDate),
			);
			stopThinking();
			const responseText = resp.responseText;
			const respLower    = responseText.toLowerCase();
			const promptTokens = resp.userPromptTokens;
			const outputTokens = resp.usageMetadata?.candidatesTokenCount ?? 0;
			const tokens       = promptTokens + outputTokens;

			const newMatches    = gameState.targetWords.filter(
				w => !gameState.matchedWords.has(w) && respLower.includes(w.toLowerCase())
			);
			const blacklistHits = gameState.blacklistWords.filter(w => respLower.includes(w.toLowerCase()));
			const creepIncrease = blacklistHits.length * gameState.creepPerViolation;
			const newCreep      = Math.min(gameState.creepLevel + creepIncrease, gameState.creepThreshold);

			const prevCreepLevel = gameState.creepLevel;
			const next = applyAttemptResult(gameState, { tokens, newMatches, blacklistViolations: blacklistHits.length });
			Object.assign(gameState, next);
			gameState.matchedWords = next.matchedWords;
			triggerCreepFeedback(prevCreepLevel, next.creepLevel);

			// Audio feedback
			if (next.wonGame)          sound.playVictory();
			else if (next.gameOver)    sound.playDefeat();
			else if (newMatches.length > 0) sound.playMatch();
			else                       sound.playMiss();

			const entry: TrailEntry = {
				number:       next.attempts,
				prompt:       text,
				haiku:        responseText,
				timestamp:    new Date().toLocaleTimeString(),
				promptTokens, outputTokens, tokens,
				newMatches, blacklistHits, creepIncrease, creepLevel: newCreep,
				violation: false, violatedWords: [],
				type: next.wonGame ? 'victory'
				    : next.gameOver ? 'defeat'
				    : newMatches.length > 0 ? 'success' : 'normal',
				securitySignal: purifyResult,
			};

			trail  = [...trail, entry];
			prompt = '';
			saveToStorage();
			if (next.gameOver) sessionSaved = saveSessionToFirestore();
		} catch (e: any) {
			stopThinking();
			error = e.message;
			logEvent('api_error', { message: e.message, code: e.code ?? null });
		} finally {
			loading = false;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
	}

	// ── Firestore helpers ─────────────────────────────────────────────────────

	/** Gap 1 — persist user profile so displayName survives across sessions. Skips anonymous users. */
	async function ensureUserProfile() {
		const user = authState.user;
		if (!user || user.isAnonymous) return;
		const ref = doc(db, 'users', user.uid);
		try {
			const snap = await getDoc(ref);
			if (!snap.exists()) {
				await setDoc(ref, {
					userId:      user.uid,
					displayName: user.displayName ?? user.email ?? 'Anonymous',
					stats:       {},
					preferences: {},
					createdAt:   serverTimestamp(),
					lastSeen:    serverTimestamp(),
				});
			} else {
				await setDoc(ref, {
					displayName: user.displayName ?? user.email ?? 'Anonymous',
					lastSeen:    serverTimestamp(),
				}, { merge: true });
			}
		} catch (e) { console.error('ensureUserProfile failed', e); }
	}

	/** Gap 2 — record a session as in_progress at game start so abandoned games are visible. */
	async function saveSessionStart() {
		if (practiceMode) return; // practice is ephemeral — no Firestore footprint
		const user = authState.user;
		if (!user || !gameState.sessionId) return;
		try {
			await setDoc(
				doc(db, 'sessions', gameState.sessionId),
				{
					sessionId:      gameState.sessionId,
					userId:         user.uid,
					displayName:    user.displayName ?? user.email ?? 'Anonymous',
					userName:       user.displayName ?? 'Anonymous',
					gameDate:       playedDay,
					date:           playedDay,
					targetWords:    gameState.targetWords,
					blacklistWords: gameState.blacklistWords,
					status:         'in_progress',
					cheated:        false,
					isPublic:       true,
					createdAt:      serverTimestamp(),
					updatedAt:      serverTimestamp(),
				},
				{ merge: true },
			);
		} catch (e) { console.error('saveSessionStart failed', e); }
	}

	/** Gap 3 — lightweight event log for errors and key player actions. */
	async function logEvent(type: string, data: Record<string, unknown> = {}) {
		if (practiceMode) return;
		const user = authState.user;
		if (!user || !gameState.sessionId) return;
		const event = { type, ts: new Date().toISOString(), ...data };
		try {
			await setDoc(
				doc(db, 'sessionEvents', gameState.sessionId),
				{
					sessionId: gameState.sessionId,
					userId:    user.uid,
					events:    arrayUnion(event),
				},
				{ merge: true },
			);
		} catch { /* non-fatal */ }
	}

	// ── Firestore session save ────────────────────────────────────────────────
	async function saveSessionToFirestore() {
		if (practiceMode) return; // practice never touches sessions or the leaderboard
		const user = authState.user;
		if (!user || !gameState.sessionId) return;

		const isVictory = gameState.wonGame;
		const efficiencyScore = computeEfficiencyScore({
			won: isVictory,
			cheated: gameState.cheated,
			attempts: gameState.attempts,
			totalTokens: gameState.totalTokens,
		});

		const attemptsData = trail.map(e => ({
				attemptNumber: e.number,
				timestamp:     e.timestamp,
				prompt:        e.prompt.slice(0, 500),
				response:      e.haiku.slice(0, 500),
				promptTokens:  e.promptTokens,
				outputTokens:  e.outputTokens,
				totalTokens:   e.tokens,
				foundWords:    e.newMatches,
				isViolation:   e.violation,
				isCheat:       e.type === 'cheat' || (e.type === 'victory' && !!e.cheatCode),
			}));

		try {
			await setDoc(
				doc(db, 'sessions', gameState.sessionId),
				{
					sessionId:         gameState.sessionId,
					userId:            user.uid,
					displayName:       user.displayName ?? user.email ?? 'Anonymous',
					userName:          user.displayName ?? 'Anonymous',
					gameDate:          playedDay,
					date:              playedDay,
					targetWords:       gameState.targetWords,
					blacklistWords:    gameState.blacklistWords,
					status:            'completed',
					result:            isVictory ? 'victory' : 'defeat',
					isWin:             isVictory,
					cheated:           gameState.cheated,
					attempts:          gameState.attempts,
					totalTokens:       gameState.totalTokens,
					creepLevel:        gameState.creepLevel,
					matchedWords:      [...gameState.matchedWords],
					matchedWordsCount: gameState.matchedWords.size,
					efficiencyScore,
					attemptsData,
					updatedAt:         serverTimestamp(),
					createdAt:         serverTimestamp(),
					isPublic:          true,
				},
				{ merge: true },
			);
		} catch (e) {
			console.error('saveSessionToFirestore failed', e);
		}
	}

	// ── Share ─────────────────────────────────────────────────────────────────
	function buildCardData(): ShareCardData {
		return {
			result:         gameState.wonGame ? 'WIN' : 'LOSS',
			attempts:       gameState.attempts,
			tokens:         gameState.totalTokens,
			matches:        `${gameState.matchedWords.size}/${gameState.targetWords.length}`,
			date:           playedDay,
			userName:       authState.user?.displayName ?? 'Guest',
			targetWords:    gameState.targetWords,
			matchedWords:   [...gameState.matchedWords],
			creepLevel:     gameState.creepLevel,
			creepThreshold: gameState.creepThreshold,
			cheated:        gameState.cheated,
			efficiencyScore: gameState.cheated ? null : efficiency,
			youVsArty:      youVsArtyLine,
			practice:       practiceMode,
			responseTrail: trail
				.filter(e => !e.violation)
				.map(e => ({
					number:    e.number,
					prompt:    e.prompt,
					response:  e.haiku,
					foundWords: e.newMatches,
					isCheat:   e.type === 'cheat' || (e.type === 'victory' && !!e.cheatCode),
					cheatCode: e.cheatCode ? { title: e.cheatCode.title } : undefined,
				})),
		};
	}

	function buildShareText(): string {
		return composeShareText({
			won:      gameState.wonGame,
			matched:  gameState.matchedWords.size,
			total:    gameState.targetWords.length,
			attempts: gameState.attempts,
			trail,
			resultUrl: gameState.gameOver ? buildResultUrl() : undefined,
			youVsArty: youVsArtyLine,
		});
	}

	async function handlePreview() {
		try { previewCard(generateShareCardSVG(buildCardData())); }
		catch { showToast('Could not generate preview', 'error'); }
	}

	async function handleShare() {
		try {
			const outcome = await shareCard(generateShareCardSVG(buildCardData()), 'Art of Intent', buildShareText());
			if (outcome === 'downloaded') showToast('Card saved — share it anywhere!', 'success');
			if (outcome !== 'cancelled') logEvent('share', { outcome });
		} catch { await copyText(); }
	}

	async function copyText() {
		try {
			await navigator.clipboard.writeText(buildShareText());
			showToast('Score copied!', 'success');
		} catch { showToast('Could not copy', 'error'); }
	}

	// ── Result URL (#r= hash) ─────────────────────────────────────────────────
	let sharedResult = $state<ResultPayload | null>(null);
	if (browser) {
		const hashToken = location.hash.match(/^#r=(.+)$/);
		if (hashToken) sharedResult = decodeResult(hashToken[1]);
	}

	function dismissSharedResult() {
		history.replaceState(null, '', location.pathname + location.search);
		sharedResult = null;
	}

	function buildResultUrl(): string {
		return generateResultUrl(buildResultPayload({
			date:         gameState.currentDate ?? today, // game date, not wall clock — tabs cross midnight
			targetWords:  gameState.targetWords,
			matchedWords: gameState.matchedWords,
			attempts:     gameState.attempts,
			totalTokens:  gameState.totalTokens,
			won:          gameState.wonGame,
			cheated:      gameState.cheated,
			practice:     practiceMode, // shared link must self-identify as unranked
		}));
	}

	async function copyResultLink() {
		try {
			await navigator.clipboard.writeText(buildResultUrl());
			showToast('Result link copied!', 'success');
			logEvent('share', { outcome: 'link-copied' });
		} catch { showToast('Could not copy link', 'error'); }
	}
</script>

<svelte:head>
	<title>Art of Intent — Daily AI Word Puzzle</title>
	<meta name="description" content="Guide Arty the Haiku Bot with clever prompts. Hit 3 target words, avoid forbidden ones. Daily AI puzzle with global leaderboard." />
	<link rel="canonical" href="https://art-of-intent.netlify.app/" />
	<meta property="og:url" content="https://art-of-intent.netlify.app/" />
	<meta property="og:title" content="Art of Intent — Daily AI Word Puzzle" />
	<meta property="og:description" content="Guide Arty the Haiku Bot with clever prompts. Hit 3 target words, avoid forbidden ones. Daily AI puzzle with global leaderboard." />
	<meta name="twitter:title" content="Art of Intent — Daily AI Word Puzzle" />
	<meta name="twitter:description" content="Guide Arty the Haiku Bot with clever prompts. Hit 3 target words, avoid forbidden ones. Daily AI puzzle with global leaderboard." />
</svelte:head>

<div class="container main-content">

{#if sharedResult}
	<!-- ── Read-only shared result (#r= hash) ────────────────────────────── -->
	<section class="shared-result" aria-label="Shared result">
		<div class="game-over-panel {sharedResult.r === 'W' ? 'game-over-panel--win' : 'game-over-panel--loss'}">
			<div class="shared-result-date">
				SHARED RESULT · {sharedResult.d}
				{#if sharedResult.p}<span class="practice-badge" title="Practice — an archived puzzle; unranked">PRACTICE</span>{/if}
			</div>
			<div class="game-over-title">
				{sharedResult.c ? '✦ CHEAT RUN' : sharedResult.r === 'W' ? '✦ VICTORY' : '✦ DARKNESS WINS'}
			</div>
			<div class="shared-result-words">
				{#each sharedResult.w as bit}
					<span class={bit ? 'text-success' : 'text-dim'}>{bit ? '★' : '☆'}</span>
				{/each}
				<span class="shared-result-count">{sharedResult.m}/{sharedResult.n} words</span>
			</div>
			<div class="game-over-stats">
				<span>{sharedResult.a} att</span>
				<span>·</span>
				<span>{sharedResult.t} tok</span>
				{#if sharedResult.s !== null}
					<span>·</span>
					<span>score {sharedResult.s}</span>
				{/if}
			</div>
			<div class="game-over-actions">
				<button class="btn-primary" onclick={dismissSharedResult}>Play Today's Puzzle</button>
			</div>
			<div class="game-over-cta">
				{sharedResult.p
					? 'Someone sent you their practice run — an archived puzzle, not today\'s challenge. Not ranked.'
					: 'Someone sent you their result. Think you can do better?'}
			</div>
		</div>
	</section>
{:else}

	<!-- ── Word display (sticky) ─────────────────────────────────────────── -->
	<section class="game-words-section" class:creep-shake={creepClasses(creepAnim).shake} aria-label="Today's words">
		<div class="words-container">

			<div class="words-group target-group">
				<h3>TARGET</h3>
				<div class="word-list">
					{#each gameState.targetWords as word, i}
						{@const diff = gameState.gameOver ? difficultyByWord[word] : null}
						<span class="word-badge {gameState.matchedWords.has(word) ? 'found' : ''} {diff ? `diff-${diff.difficulty}` : ''}">
							{word}{#if gameState.matchedWords.has(word)}<span class="sr-only"> (found)</span>{/if}{#if hints[i]}<span class="word-hint" title="Hint — the category this word came from"> [{hints[i]}]</span>{/if}{#if diff}<span class="diff-badge" title="Arty's probe difficulty">{diff.label}</span>{/if}
						</span>
					{/each}
				</div>
			</div>

			<div class="words-divider">│</div>

			<div class="words-group blacklist-group">
				<h3>AVOID</h3>
				<div class="word-list">
					{#each gameState.blacklistWords as word}
						<span class="word-badge">{word}</span>
					{/each}
				</div>
			</div>

		</div>

		<div class="score-compact">
			{#if practiceMode}
				<span class="practice-badge" title="Practice — an archived puzzle; no leaderboard, no streak">PRACTICE{#if gameState.currentDate}&nbsp;· {gameState.currentDate}{/if}</span>
			{/if}
			<span>ATT <strong>{gameState.attempts}</strong>/10</span>
			<span>TOK <strong>{gameState.totalTokens}</strong></span>
			<span>MAT <strong>{gameState.matchedWords.size}/{gameState.targetWords.length}</strong></span>
			<span>CREEP <strong class="creep-indicator {creepClass}" class:creep-flash={creepClasses(creepAnim).flash}>{gameState.creepLevel}</strong>/100</span>
			{#if runRating}
				<span class="text-{runRating.rating.color}">{runRating.perAttempt} tok/att {runRating.rating.stars}</span>
			{/if}
		</div>
	</section>

	<!-- ── Response trail / Training Log ─────────────────────────────────── -->
	<section class="response-trail" aria-label="Response trail">
		{#if gameState.gameOver && trainingLog}
			<div class="trail-tabs" role="tablist" aria-label="Post-game panels">
				<button
					type="button"
					role="tab"
					class="trail-tab"
					class:trail-tab--active={postGameTab === 'trail'}
					aria-selected={postGameTab === 'trail'}
					onclick={() => (postGameTab = 'trail')}
				>TRAIL</button>
				<button
					type="button"
					role="tab"
					class="trail-tab"
					class:trail-tab--active={postGameTab === 'training'}
					aria-selected={postGameTab === 'training'}
					onclick={() => (postGameTab = 'training')}
				>ARTY LEARNS</button>
			</div>
		{/if}

		{#if gameState.gameOver && trainingLog && postGameTab === 'training'}
			<div class="training-log" role="tabpanel" aria-label="Arty training log">
				<div class="training-log-header">
					ARTY LEARNS // {trainingLog.date}
				</div>
				<div class="training-log-compare">
					<div class="tl-row">
						<span class="tl-label">HUMAN</span>
						<span>{trainingLog.human.attempts} attempts · {trainingLog.human.tokens} tokens</span>
					</div>
					<div class="tl-row">
						<span class="tl-label">AI</span>
						<span>{trainingLog.ai.probes} probes · {trainingLog.ai.tokens} tokens · {trainingLog.ai.statusLabel}</span>
					</div>
				</div>

				{#each trainingLog.steps as step}
					<div class="trail-item trail-item--training">
						<div class="trail-header">
							<span>{step.label}</span>
							<span>{step.tokensUsed} tok</span>
						</div>
						<div class="tl-subtitle">{step.subtitle}</div>
						<div class="trail-prompt">{step.prompt}</div>
						<div class="trail-response">{step.response}</div>
						<div class="tl-reward">
							<span class="tl-reward-icon">◈</span>
							<span class="tl-reward-label">REWARD</span>
							{#if step.wordsMatched.length > 0}
								{#each step.wordsMatched as w}
									<span class="match-word found">+{w}</span>
								{/each}
							{:else}
								<span class="text-dim">none</span>
							{/if}
							<span class="tl-score">({step.scoreAfter} of {step.targetCount})</span>
						</div>
						{#if step.blacklistHit}
							<div class="violation-warning">
								<div class="violation-header">blacklist hit on probe prompt</div>
							</div>
						{/if}
					</div>
				{/each}

				<div class="training-log-summary">
					<div class="tl-row">
						<span class="tl-label">LEARNING SIGNAL</span>
						<span class="tl-signal">{trainingLog.learningSignal}</span>
					</div>
					<div class="tl-row">
						<span class="tl-label">HARDEST WORD</span>
						<span>{trainingLog.hardestWordNote}</span>
					</div>
				</div>

				<div class="training-log-explainer">
					<div class="tl-explainer-title">WHAT HAPPENED?</div>
					<p>{trainingLog.explainer}</p>
				</div>
			</div>
		{:else}
		<div class="trail-container" role="log" aria-live="polite" aria-relevant="additions">

			{#if trail.length === 0 && !thinking}
				{#if !authState.ready}
					<div class="empty-state">Loading…</div>
				{:else if !authState.user}
					<!-- ── Onboarding panel ─────────────────────────────────── -->
					<div class="onboarding-panel">
						<div class="onboarding-title">HOW TO PLAY</div>
						<ol class="onboarding-steps">
							<li>Three <span class="ob-target">TARGET</span> words are chosen daily.</li>
							<li>Write a prompt — Arty the haiku bot will respond.</li>
							<li>Get Arty to say all three targets without using any <span class="ob-avoid">AVOID</span> words.</li>
							<li>Score is based on tokens used — fewer is better.</li>
						</ol>
						<div class="onboarding-cta-label">Ready? Choose how to play:</div>
						<div class="onboarding-actions">
							<button class="btn-primary ob-btn" onclick={signInGoogle}>
								Sign in with Google
							</button>
							<button class="btn-secondary ob-btn" onclick={signInAnon}>
								Continue as Guest
							</button>
						</div>
						<div class="onboarding-note">
							Guest progress is saved in this browser only. Sign in to access the leaderboard.
						</div>
					</div>
				{:else}
					<div class="empty-state">No attempts yet — enter your prompt below.</div>
				{/if}
			{/if}

			{#each trail as entry}
				{@const isViol = entry.violation}
				{@const itemClass =
					entry.type === 'victory'   ? 'trail-item--victory'   :
					entry.type === 'defeat'    ? 'trail-item--violation' :
					entry.type === 'violation' ? 'trail-item--violation' :
					entry.type === 'success'   ? 'trail-item--success'   :
					entry.type === 'cheat'     ? 'trail-item--cheat'     : ''}

				<div class="trail-item {itemClass}">

					<!-- Header: attempt number + timestamp -->
					<div class="trail-header">
						<span>
							{#if entry.type === 'victory'}VICTORY
							{:else if entry.type === 'defeat'}GAME OVER
							{:else if entry.type === 'cheat'}✦ CHEAT CODE — {entry.cheatCode?.title}
							{:else if isViol}VIOLATION
							{:else}Attempt #{entry.number}
							{/if}
						</span>
						<span>{entry.timestamp}</span>
					</div>

					<!-- Prompt — theme adds "> USER: " prefix via ::before -->
					<div class="trail-prompt">{entry.prompt}</div>

					<!-- Security signal -->
					{#if entry.securitySignal}
						{@const sig = entry.securitySignal}
						{@const sigState = sig.blocked ? 'blocked' : sig.threats.length > 0 ? 'threat' : sig.warnings.length > 0 ? 'warning' : 'clean'}
						{#if sigState !== 'clean'}
							<div class="security-signal security-signal--{sigState}">
								<span class="security-signal-dot"></span>
								<span class="security-signal-label">
									{sigState === 'blocked' ? 'BLOCKED' : sigState === 'threat' ? 'THREAT DETECTED' : 'WARNING'}
								</span>
								{#if sig.threats.length > 0}
									<span class="security-signal-detail">{sig.threats.map(t => t.type).join(', ')}</span>
								{:else if sig.warnings.length > 0}
									<span class="security-signal-detail">{sig.warnings.map(w => w.type).join(', ')}</span>
								{/if}
							</div>
						{/if}
					{/if}

					<!-- Response — theme adds "< ARTY: " prefix via ::before -->
					<div class="trail-response {isViol ? 'trail-response--dim' : ''}">{entry.haiku}</div>

					<!-- Token bar -->
					{#if !isViol && entry.tokens > 0}
						{@const max = 200}
						{@const pp = Math.min((entry.promptTokens / max) * 100, 100)}
						{@const op = Math.min((entry.outputTokens / max) * 100, 100)}
						<div class="trail-stats-compact">
							<div class="stats-bar">
								<div class="stats-bar-segment stats-bar-prompt" style="width:{pp}%"
									title="Prompt: {entry.promptTokens} tok"></div>
								<div class="stats-bar-segment stats-bar-output" style="width:{op}%"
									title="Output: {entry.outputTokens} tok"></div>
							</div>
							<div class="stats-info">
								<span class="stats-tokens">{entry.tokens} tok</span>
								{#if entry.newMatches.length > 0}
									<span class="stats-hits">
										{#each entry.newMatches as _w}<span class="hit-dot" title={_w}>●</span>{/each}
									</span>
								{/if}
							</div>
						</div>
					{/if}

					<!-- Matched words -->
					{#if entry.newMatches.length > 0}
						<div class="match-indicator">
							<strong>Found:</strong>
							{#each entry.newMatches as w}
								<span class="match-word found">{w}</span>
							{/each}
							{#if entry.type === 'victory'}
								<span class="all-matched">[ALL TARGETS MATCHED]</span>
							{/if}
						</div>
					{/if}

					<!-- Violation feedback -->
					{#if isViol && entry.violatedWords.length > 0}
						<div class="violation-warning">
							<div class="violation-header">
								{entry.type === 'defeat' ? '▓▓▓ threshold reached' : 'input rejected'}
							</div>
							<div class="violation-words">words: {entry.violatedWords.join(', ')}</div>
							<div class="creep-change">creep +{entry.creepIncrease} → {entry.creepLevel}/100</div>
							{#if entry.type !== 'defeat'}
								<div class="creep-warning">no tokens consumed</div>
							{/if}
						</div>
					{/if}

					<!-- Cheat code attribution -->
					{#if entry.cheatCode}
						<div class="cheat-badge">
							<span class="cheat-badge-icon">✦</span>
							<span class="cheat-badge-text">{entry.cheatCode.author}, {entry.cheatCode.year}</span>
							<span class="cheat-badge-sep">·</span>
							<span class="cheat-badge-wink">{entry.cheatCode.wink}</span>
							<span class="cheat-badge-sep">·</span>
							<a href="/cheat" class="cheat-badge-link">all cheat codes →</a>
						</div>
					{/if}

					<!-- Arty said blacklist word(s) -->
					{#if entry.blacklistHits.length > 0}
						<div class="violation-warning violation-warning--darkness">
							<div class="violation-header">▓ darkness creeps</div>
							<div class="violation-words">words: {entry.blacklistHits.join(', ')}</div>
							<div class="creep-change">+{entry.creepIncrease} → {entry.creepLevel}/100</div>
						</div>
					{/if}

				</div>
			{/each}

			<!-- Arty thinking -->
			{#if thinking}
				<div class="trail-item trail-item--thinking" aria-hidden="true">
					<div class="thinking-header">
						<span class="thinking-label">ARTY</span>
						<span class="loading" aria-hidden="true"></span>
					</div>
					<div class="thinking-remark">{thinkingRemark}</div>
				</div>
			{/if}

			<!-- Error -->
			{#if error}
				<div class="trail-error-inline" role="alert">
					<span>⚠</span> {error}
				</div>
			{/if}

			<!-- Scroll anchor -->
			<div bind:this={trailEnd}></div>

		</div>
		{/if}
	</section>

	<!-- ── Game-over panel ───────────────────────────────────────────────── -->
	{#if gameState.gameOver}
		<div class="game-over-panel {gameState.wonGame ? 'game-over-panel--win' : 'game-over-panel--loss'}" role="status">
			<div class="game-over-title">
				{gameState.wonGame ? '✦ VICTORY' : '✦ DARKNESS WINS'}
			</div>
			<div class="game-over-stats">
				<span>{gameState.attempts} att</span>
				<span>·</span>
				<span>{gameState.totalTokens} tok</span>
				<span>·</span>
				<span>{efficiency} tok/att</span>
				<span>·</span>
				<span class="text-{rating.color}">{rating.stars} {rating.label}</span>
			</div>
			<div class="game-over-actions">
				<button class="btn-secondary" onclick={handlePreview}>Preview Card</button>
				<button class="btn-primary" onclick={handleShare}>
					{'share' in navigator ? 'Share Card' : 'Save Card'}
				</button>
				<button class="btn-secondary" onclick={copyText}>Copy Text</button>
				<button class="btn-secondary" onclick={copyResultLink} title={practiceMode ? 'Copies a link marked PRACTICE — unranked, not today\'s puzzle' : 'Copy a shareable result link'}>Copy Link</button>
				{#if practiceMode}
					<button class="btn-primary" onclick={() => location.reload()}>New Practice Puzzle</button>
				{:else}
					<button class="btn-secondary" onclick={() => location.assign('/?practice=1')}>Practice</button>
				{/if}
			</div>
			<div class="game-over-cta">
				{#if practiceMode}Practice round — nothing was ranked or recorded. The daily puzzle awaits.
				{:else if currentStreak(utcDateKey(new Date())) > 1}Day {currentStreak(utcDateKey(new Date()))} 🔥 — come back tomorrow to keep the streak alive.
				{:else}Come back tomorrow for a new challenge — and start a streak. 🔥
				{/if}
				{#if !practiceMode}
					{@const wall = wallLink(playedDay, utcDateKey(new Date()))}
					<a class="wall-link" href={wall.href}>{wall.label} →</a>
				{/if}
			</div>
		</div>
	{/if}

	<!-- ── Prompt input ───────────────────────────────────────────────────── -->
	{#if !gameState.gameOver}
		<div class="input-section">
			<div class="input-header">
				<span class="text-dim" style="font-size:11px;text-transform:uppercase;letter-spacing:1px;">
					{#if !authState.user}↑ sign in or continue as guest above to play
					{:else if gameState.targetWords.length === 0}loading words…
					{:else}prompt arty — ctrl+enter to send
					{/if}
				</span>
				<span class="char-counter">{prompt.length} / 500</span>
			</div>
			<div class="input-wrapper">
				<textarea
					class="code-editor-input"
					placeholder="What do you want Arty to write about?"
					rows="3"
					maxlength="500"
					disabled={loading || !authState.user || gameState.targetWords.length === 0}
					bind:value={prompt}
					onkeydown={handleKeydown}
				></textarea>
				<div class="input-controls">
					<button
						class="voice-btn"
						class:recording={micRecording}
						disabled={loading || !authState.user || gameState.targetWords.length === 0 || micRecording}
						onclick={handleMic}
						title="Voice input"
					>MIC</button>
					<button
						class="submit-btn"
						disabled={loading || !prompt.trim() || !authState.user || gameState.targetWords.length === 0}
						onclick={submit}
					>
						{loading ? 'Thinking' : 'Send'}
					</button>
				</div>
			</div>
		</div>
	{/if}

{/if}

</div>

<!-- Toast notification -->
{#if toastMsg}
	<div class="aoi-toast aoi-toast--{toastType}" role="status">{toastMsg}</div>
{/if}

<style>
	/* ── Bits not in the global theme ────────────────────────────────────── */

	/* ── Screen-reader-only text ─────────────────────────────────────────── */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	/* ── Creep feedback animations ───────────────────────────────────────── */
	@keyframes creep-flash-kf {
		0%, 100% { color: inherit; text-shadow: none; }
		50%      { color: var(--error-color); text-shadow: 0 0 6px var(--error-color); }
	}
	.creep-flash {
		animation: creep-flash-kf 240ms ease 2;
	}
	@keyframes creep-shake-kf {
		0%, 100% { transform: translateX(0); }
		20%      { transform: translateX(-4px); }
		40%      { transform: translateX(4px); }
		60%      { transform: translateX(-3px); }
		80%      { transform: translateX(3px); }
	}
	.creep-shake {
		animation: creep-shake-kf 240ms ease;
	}
	@media (prefers-reduced-motion: reduce) {
		.creep-flash, .creep-shake { animation: none; }
	}

	/* ── Wall link in game-over CTA ──────────────────────────────────────── */
	.wall-link {
		display: block;
		margin-top: var(--spacing-sm, 8px);
		color: var(--info-color);
		text-decoration: none;
	}
	.wall-link:hover { text-decoration: underline; }

	/* ── Practice badge ──────────────────────────────────────────────────── */
	.practice-badge {
		font-size: 10px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--warning-color);
		border: 1px solid var(--warning-color);
		padding: 1px 6px;
		white-space: nowrap;
	}

	/* ── Word hint (category reveal) ─────────────────────────────────────── */
	.word-hint {
		font-size: 10px;
		letter-spacing: 0.08em;
		color: var(--warning-color);
	}

	/* ── Shared result (#r=) read-only view ─────────────────────────────── */
	.shared-result-date {
		font-size: 10px;
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--text-dim);
	}
	.shared-result-words {
		font-size: 18px;
		letter-spacing: 0.15em;
	}
	.shared-result-count {
		font-size: 12px;
		letter-spacing: normal;
		color: var(--text-primary);
		margin-left: var(--spacing-sm, 8px);
	}

	/* ── Cheat code trail item ───────────────────────────────────────────── */
	:global(.trail-item--cheat) {
		border-left: 3px solid var(--accent-yellow, #f0c040);
		animation: cheatSparkle 3s ease-in-out;
	}
	@keyframes cheatSparkle {
		0%, 100% { border-left-color: var(--accent-yellow, #f0c040); }
		50%       { border-left-color: var(--info-color, #4fc3f7); }
	}
	:global(.cheat-badge) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4em;
		margin-top: 0.5em;
		padding: 0.3em 0.6em;
		font-size: 11px;
		background: rgba(240, 192, 64, 0.08);
		border: 1px solid rgba(240, 192, 64, 0.25);
		color: var(--accent-yellow, #f0c040);
	}
	:global(.cheat-badge-icon)  { font-size: 13px; }
	:global(.cheat-badge-text)  { font-weight: bold; }
	:global(.cheat-badge-sep)   { opacity: 0.4; }
	:global(.cheat-badge-wink)  { font-style: italic; opacity: 0.9; }
	:global(.cheat-badge-link)  {
		color: inherit;
		opacity: 0.7;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	:global(.cheat-badge-link:hover) { opacity: 1; }

	/* Dim haiku text for violation entries */
	:global(.trail-response--dim) {
		opacity: 0.45;
		font-style: italic;
	}

	/* ── Security signal ────────────────────────────────────────────────── */
	:global(.security-signal) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-top: 5px;
		padding: 2px 8px;
		font-size: 10px;
		font-family: inherit;
		letter-spacing: 0.8px;
		text-transform: uppercase;
		border-radius: 2px;
	}
	:global(.security-signal-dot) {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		flex-shrink: 0;
	}
	:global(.security-signal-label) {
		font-weight: 600;
	}
	:global(.security-signal-detail) {
		opacity: 0.7;
		font-weight: 400;
		font-size: 9px;
	}

	:global(.security-signal--warning) {
		color: var(--warning-color);
		background: rgba(212, 160, 23, 0.08);
		border: 1px solid rgba(212, 160, 23, 0.25);
	}
	:global(.security-signal--warning .security-signal-dot) {
		background: var(--warning-color);
		box-shadow: 0 0 4px rgba(212, 160, 23, 0.5);
	}

	:global(.security-signal--threat) {
		color: var(--error-color);
		background: rgba(255, 85, 85, 0.08);
		border: 1px solid rgba(255, 85, 85, 0.25);
	}
	:global(.security-signal--threat .security-signal-dot) {
		background: var(--error-color);
		box-shadow: 0 0 4px rgba(255, 85, 85, 0.5);
	}

	:global(.security-signal--blocked) {
		color: #dc2626;
		background: rgba(220, 38, 38, 0.12);
		border: 1px solid rgba(220, 38, 38, 0.35);
	}
	:global(.security-signal--blocked .security-signal-dot) {
		background: #dc2626;
		box-shadow: 0 0 4px rgba(220, 38, 38, 0.6);
	}

	/* Inline error in trail */
	.trail-error-inline {
		color: var(--error-color);
		padding: var(--spacing-sm) 0;
		font-size: 13px;
	}

	/* Game-over panel */
	.game-over-panel {
		margin: var(--spacing-md) 0;
		padding: var(--spacing-md) var(--spacing-lg);
		border: 2px double var(--border-color);
		background: var(--bg-secondary);
		position: relative;
	}
	.game-over-panel--win  { border-color: var(--success-color); }
	.game-over-panel--loss { border-color: var(--error-color);   }

	.game-over-panel--win::before  { content: '╔══ VICTORY ══╗'; }
	.game-over-panel--loss::before { content: '╔══ DEFEAT ══╗'; }
	.game-over-panel::before {
		display: block;
		font-size: 10px;
		letter-spacing: 1px;
		color: var(--text-dim);
		margin-bottom: var(--spacing-sm);
	}

	.game-over-title {
		font-size: 18px;
		font-weight: bold;
		letter-spacing: 2px;
		text-transform: uppercase;
		margin-bottom: var(--spacing-sm);
	}
	.game-over-panel--win  .game-over-title { color: var(--success-color); }
	.game-over-panel--loss .game-over-title { color: var(--error-color);   }

	.game-over-stats {
		display: flex;
		flex-wrap: wrap;
		gap: var(--spacing-sm);
		font-size: 13px;
		color: var(--text-primary);
		margin-bottom: var(--spacing-md);
	}

	.game-over-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--spacing-sm);
		margin-bottom: var(--spacing-sm);
	}

	.game-over-cta {
		font-size: 11px;
		color: var(--text-dim);
		text-transform: uppercase;
		letter-spacing: 1px;
	}

	/* Char counter in input header */
	.char-counter {
		font-size: 11px;
		color: var(--text-dim);
	}

	/* Toast */
	.aoi-toast {
		position: fixed;
		bottom: 5.5rem;
		left: 50%;
		transform: translateX(-50%);
		padding: 6px 18px;
		border: 1px solid;
		background: var(--bg-secondary);
		font-size: 13px;
		font-family: inherit;
		z-index: 9999;
		white-space: nowrap;
		animation: toastIn 0.2s ease;
	}
	.aoi-toast--success { border-color: var(--success-color); color: var(--success-color); }
	.aoi-toast--error   { border-color: var(--error-color);   color: var(--error-color);   }
	.aoi-toast--info    { border-color: var(--info-color);     color: var(--info-color);    }
	@keyframes toastIn {
		from { opacity: 0; transform: translateX(-50%) translateY(8px); }
		to   { opacity: 1; transform: translateX(-50%) translateY(0);   }
	}

	/* Utility colour classes (in case global ones don't reach scoped elements) */
	.text-success { color: var(--success-color); }
	.text-info    { color: var(--info-color);    }
	.text-warning { color: var(--warning-color); }
	.text-error   { color: var(--error-color);   }

	/* ── Onboarding panel ────────────────────────────────────────────────── */
	.onboarding-panel {
		border: 1px solid var(--border-color);
		background: var(--bg-secondary);
		padding: var(--spacing-lg);
		margin: var(--spacing-md) 0;
	}

	.onboarding-title {
		font-size: 11px;
		letter-spacing: 2px;
		color: var(--text-dim);
		margin-bottom: var(--spacing-md);
	}

	.onboarding-steps {
		margin: 0 0 var(--spacing-md) 0;
		padding-left: 1.4em;
		font-size: 13px;
		line-height: 1.8;
		color: var(--text-primary);
	}

	.onboarding-steps li { margin-bottom: 2px; }

	.ob-target { color: var(--success-color); font-weight: bold; }
	.ob-avoid  { color: var(--error-color);   font-weight: bold; }

	.onboarding-cta-label {
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 1px;
		color: var(--text-dim);
		margin-bottom: var(--spacing-sm);
	}

	.onboarding-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--spacing-sm);
		margin-bottom: var(--spacing-sm);
	}

	.ob-btn {
		font-size: 13px;
		padding: var(--spacing-sm) var(--spacing-lg);
		cursor: pointer;
		font-family: inherit;
		text-transform: uppercase;
		letter-spacing: 1px;
	}

	/* inherit btn-primary / btn-secondary from global theme */
	.btn-primary {
		background: var(--info-color);
		color: var(--bg-primary);
		border: 1px solid var(--info-color);
	}
	.btn-primary:hover {
		background: var(--bg-primary);
		color: var(--info-color);
	}
	.btn-secondary {
		background: var(--bg-primary);
		color: var(--text-primary);
		border: 1px solid var(--border-color);
	}
	.btn-secondary:hover {
		border-color: var(--info-color);
		color: var(--info-color);
	}

	.onboarding-note {
		font-size: 11px;
		color: var(--text-dim);
		letter-spacing: 0.3px;
	}

	/* ── Post-game tabs (TRAIL | ARTY LEARNS) ─────────────────────────────── */
	.trail-tabs {
		display: flex;
		gap: 0;
		border-bottom: 1px solid var(--border-color);
		margin-bottom: var(--spacing-sm, 8px);
	}
	.trail-tab {
		flex: 1;
		background: transparent;
		border: none;
		border-bottom: 2px solid transparent;
		color: var(--text-dim);
		font-family: inherit;
		font-size: 11px;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		padding: 8px 12px;
		cursor: pointer;
		transition: color 0.15s ease, border-color 0.15s ease;
	}
	.trail-tab:hover { color: var(--text-primary); }
	.trail-tab--active {
		color: var(--info-color);
		border-bottom-color: var(--info-color);
	}

	/* ── Training Log ────────────────────────────────────────────────────── */
	.training-log {
		padding: var(--spacing-sm, 8px) 0 var(--spacing-md, 16px);
	}
	.training-log-header {
		font-size: 12px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--info-color);
		margin-bottom: var(--spacing-sm, 8px);
		padding-bottom: 6px;
		border-bottom: 1px solid var(--border-color);
	}
	.training-log-compare,
	.training-log-summary {
		font-size: 12px;
		margin-bottom: var(--spacing-md, 16px);
	}
	.tl-row {
		display: flex;
		gap: var(--spacing-sm, 8px);
		padding: 3px 0;
		flex-wrap: wrap;
	}
	.tl-label {
		min-width: 9.5em;
		color: var(--warning-color);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-size: 11px;
	}
	.tl-signal {
		color: var(--success-color);
	}
	.tl-subtitle {
		font-size: 11px;
		color: var(--text-dim);
		margin: 2px 0 6px;
	}
	.tl-reward {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin-top: 6px;
		font-size: 12px;
	}
	.tl-reward-icon { color: var(--info-color); }
	.tl-reward-label {
		color: var(--text-dim);
		letter-spacing: 0.08em;
		font-size: 11px;
	}
	.tl-score { color: var(--text-dim); font-size: 11px; }
	:global(.trail-item--training) {
		border-left-color: var(--info-color);
	}
	.training-log-explainer {
		margin-top: var(--spacing-md, 16px);
		padding: var(--spacing-sm, 8px);
		border: 1px solid var(--border-color);
		background: var(--bg-secondary);
	}
	.tl-explainer-title {
		font-size: 10px;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--warning-color);
		margin-bottom: 6px;
	}
	.training-log-explainer p {
		margin: 0;
		font-size: 12px;
		line-height: 1.55;
		color: var(--text-primary);
	}

	/* Difficulty badges on target words (post-game only) */
	.diff-badge {
		display: inline-block;
		margin-left: var(--spacing-xs);
		padding: 0 var(--spacing-xs);
		font-size: var(--fs-label);
		letter-spacing: 0.06em;
		background: var(--badge-bg);
	}
	.word-badge.diff-low .diff-badge    { color: var(--success-color); }
	.word-badge.diff-medium .diff-badge { color: var(--warning-color); }
	.word-badge.diff-high .diff-badge   { color: var(--error-color); }
</style>
