<script lang="ts">
	import { page } from '$app/stores';
	import { authState, signInGoogle, signInAnon, signOutUser } from '$lib/stores/auth.svelte';
	import { initStreak, currentStreak } from '$lib/stores/streak.svelte';
	import { utcDateKey } from '$lib/game-date';
	import { onMount } from 'svelte';

	let { children } = $props();

	// Read the clock inside the derivation: a tab left open crosses midnight.
	const streak = $derived(currentStreak(utcDateKey(new Date())));

	let splashDismissed = $state(false);
	let splashReady     = $state(false); // "READY." line appears

	onMount(() => {
		initStreak();
		document.body.classList.add('scrolled-top');

		// Reveal the "READY." line after the boot lines animate in (~2.4s)
		const readyTimer = setTimeout(() => { splashReady = true; }, 2400);

		// Dismiss splash once auth resolves (min 2.8s so the boot feels real)
		const minTimer   = setTimeout(() => {
			if (authState.ready) splashDismissed = true;
		}, 2800);

		// Watch for auth resolving after the minimum
		const interval = setInterval(() => {
			if (authState.ready && splashReady) {
				splashDismissed = true;
				clearInterval(interval);
			}
		}, 100);

		return () => {
			clearTimeout(readyTimer);
			clearTimeout(minTimer);
			clearInterval(interval);
		};
	});

	// Current section label for top-bar breadcrumb
	const section = $derived(
		$page.url.pathname === '/leaderboard' ? 'scores' :
		$page.url.pathname === '/wall'        ? 'wall' :
		$page.url.pathname === '/settings'    ? 'settings' :
		$page.url.pathname === '/about'       ? 'about' :
		$page.url.pathname === '/help'        ? 'help' :
		null
	);
</script>

<svelte:head>
	{@html `<script type="application/ld+json">${JSON.stringify({
		"@context": "https://schema.org",
		"@type": "Game",
		"@id": "https://art-of-intent.netlify.app/",
		"name": "Art of Intent",
		"description": "A daily word puzzle where players guide an AI haiku bot to say target words without using blacklisted words. Score based on token efficiency.",
		"url": "https://art-of-intent.netlify.app/",
		"genre": "Word Puzzle",
		"gameMode": "SinglePlayer",
		"gamePlatform": "Web Browser",
		"applicationCategory": "Game",
		"offers": {
			"@type": "Offer",
			"price": "0",
			"priceCurrency": "USD",
			"availability": "https://schema.org/InStock"
		},
		"potentialAction": {
			"@type": "PlayGameAction",
			"target": "https://art-of-intent.netlify.app/"
		}
	})}</script>`}
</svelte:head>

<!-- ── Splash / boot screen ─────────────────────────────────────────────── -->
<div id="splash-screen" class:dismissed={splashDismissed} aria-hidden="true">
	<div class="splash-content">
		<div class="splash-title">ART OF INTENT</div>
		<div class="splash-divider">━━━━━━━━━━━━━━━━━━━━━━━━</div>
		<div class="splash-line splash-line--1">
			<span class="splash-prompt">&gt;</span> loading daily puzzle...
		</div>
		<div class="splash-line splash-line--2">
			<span class="splash-prompt">&gt;</span> connecting to arty...
		</div>
		<div class="splash-line splash-line--3" style="opacity: {splashReady ? 1 : 0}">
			<span class="splash-prompt">&gt;</span> READY.
		</div>
		<div class="splash-cursor">█</div>
	</div>
</div>

<!-- ── Side navigation ──────────────────────────────────────────────────── -->
<nav class="side-nav" aria-label="Main navigation">
	<a href="/"            class="nav-item" class:active={$page.url.pathname === '/'}            title="Game">
		<span class="nav-icon">◈</span>
		<span class="nav-label">Game</span>
	</a>
	<a href="/leaderboard" class="nav-item" class:active={$page.url.pathname === '/leaderboard'} title="Scores">
		<span class="nav-icon">≡</span>
		<span class="nav-label">Scores</span>
	</a>
	<a href="/wall"        class="nav-item" class:active={$page.url.pathname === '/wall'}        title="Haiku Wall">
		<span class="nav-icon">❋</span>
		<span class="nav-label">Wall</span>
	</a>
	<a href="/settings"    class="nav-item" class:active={$page.url.pathname === '/settings'}    title="Settings">
		<span class="nav-icon">⚙</span>
		<span class="nav-label">Settings</span>
	</a>
	<a href="/about"       class="nav-item" class:active={$page.url.pathname === '/about'}       title="About">
		<span class="nav-icon">ⓘ</span>
		<span class="nav-label">About</span>
	</a>
	<a href="/help"        class="nav-item" class:active={$page.url.pathname === '/help'}        title="Help">
		<span class="nav-icon">?</span>
		<span class="nav-label">Help</span>
	</a>
</nav>

<!-- ── Top bar ───────────────────────────────────────────────────────────── -->
<div class="top-bar">
	<div class="top-bar-left">
		<a href="/" class="top-bar-title">
			<span class="top-bar-prompt">&gt;</span>
			<span class="top-bar-name">ART OF INTENT</span>
			{#if section}
				<span class="top-bar-section">/ {section}</span>
			{/if}
		</a>
	</div>

	<div class="top-bar-right">
		{#if streak > 0}
			<span class="top-bar-streak" title="Daily streak — play every day to keep it">Day {streak} 🔥</span>
		{/if}
		{#if authState.user}
			<span class="top-bar-user">{authState.user.displayName ?? 'guest'}</span>
			<button class="top-bar-signout" onclick={signOutUser} title="Sign out">[ sign out ]</button>
		{:else if authState.ready}
			<button class="top-bar-btn top-bar-btn--primary" onclick={signInGoogle}>[ sign in ]</button>
			<button class="top-bar-btn" onclick={signInAnon}>[ guest ]</button>
		{/if}
	</div>
</div>

<!-- ── Page content ──────────────────────────────────────────────────────── -->
<main>
	{@render children()}
</main>

<style>
	main { margin: 0; padding: 0; }

	/* ── Streak counter ───────────────────────────────────────────────── */
	.top-bar-streak {
		font-size: 11px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--warning-color);
		white-space: nowrap;
	}

	/* ── Top bar title ────────────────────────────────────────────────── */
	.top-bar-title {
		display: flex;
		align-items: center;
		gap: 6px;
		text-decoration: none;
		font-family: inherit;
	}
	.top-bar-prompt {
		color: var(--warning-color);
		font-weight: bold;
	}
	.top-bar-name {
		white-space: nowrap;
		color: var(--info-color);
		font-weight: bold;
		font-size: 13px;
		letter-spacing: 2px;
		text-transform: uppercase;
	}
	.top-bar-section {
		color: var(--text-dim);
		font-size: 11px;
		letter-spacing: 1px;
		text-transform: uppercase;
	}

	/* Phones: keep one line; the name gives way first. */
	@media (max-width: 480px) {
		.top-bar-name { font-size: 11px; letter-spacing: 1px; }
		.top-bar-user { max-width: 8ch; }
		.top-bar-section { display: none; }
	}

	/* ── Auth in top bar ──────────────────────────────────────────────── */
	.top-bar-user {
		min-width: 0;
		max-width: 16ch;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		color: var(--info-color);
		font-size: 12px;
		text-transform: uppercase;
		letter-spacing: 1px;
	}
	.top-bar-signout {
		white-space: nowrap;
		background: none;
		border: none;
		color: var(--text-dim);
		font-family: inherit;
		font-size: 11px;
		cursor: pointer;
		padding: 2px 4px;
		text-transform: lowercase;
		letter-spacing: 0.5px;
	}
	.top-bar-signout:hover { color: var(--error-color); }

	.top-bar-btn {
		background: none;
		border: 1px solid var(--border-color);
		color: var(--text-primary);
		font-family: inherit;
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 1px;
		padding: 3px 8px;
		cursor: pointer;
	}
	.top-bar-btn:hover {
		border-color: var(--info-color);
		color: var(--info-color);
	}
	.top-bar-btn--primary {
		border-color: var(--info-color);
		color: var(--info-color);
	}
	.top-bar-btn--primary:hover {
		background: var(--info-color);
		color: var(--bg-primary);
	}
</style>
