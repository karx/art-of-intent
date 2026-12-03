// Register B tokens must stay readable, and the UI-review findings must not return.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = read('../../static/dos-theme.css');
const page = read('../routes/+page.svelte');
const layout = read('../routes/+layout.svelte');

const vars = new Map<string, string>();
for (const m of css.slice(css.indexOf(':root'), css.indexOf('GLOBAL RESET')).matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
	vars.set(m[1], m[2].trim());
}
function token(name: string): string {
	const v = vars.get(name);
	if (!v) throw new Error(`missing token ${name}`);
	const ref = v.match(/^var\((--[\w-]+)\)$/);
	return ref ? token(ref[1]) : v;
}
function luminance(hex: string) {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
		.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
	const [hi, lo] = [luminance(token(a)), luminance(token(b))].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}
/** Body of the first rule whose selector line matches exactly. */
function rule(source: string, selector: string): string {
	const i = source.indexOf(`${selector} {`);
	if (i < 0) throw new Error(`missing rule ${selector}`);
	return source.slice(i, source.indexOf('}', i));
}

describe('register tokens', () => {
	it.each(['--bg-primary', '--bg-secondary'])('dim text is AA on %s', (bg) => {
		expect(contrast('--text-dim', bg)).toBeGreaterThanOrEqual(4.5);
	});

	it('ink on a filled accent is AA', () => {
		expect(contrast('--ink-on-accent', '--success-color')).toBeGreaterThanOrEqual(4.5);
	});

	it.each(['--success-color', '--warning-color', '--error-color'])('badge colour %s is AA on the badge ground', (fg) => {
		expect(contrast(fg, '--badge-bg')).toBeGreaterThanOrEqual(4.5);
	});

	it('defines the 44px tap target', () => {
		expect(token('--tap-min')).toBe('44px');
	});
});

describe('UI review findings', () => {
	it('A: difficulty badges sit on their own ground, not on the filled chip', () => {
		const badge = rule(page, '\t.diff-badge');
		expect(badge).toContain('background: var(--badge-bg)');
		expect(badge).not.toContain('opacity');
	});

	it('B: the voice button says MIC once', () => {
		expect(rule(css, '.voice-btn::before')).not.toContain('MIC');
	});

	it('E: phone overrides come after the base rules, or the cascade ignores them', () => {
		const media = layout.indexOf('@media (max-width: 480px)');
		for (const base of ['\n\t.top-bar-name {', '\n\t.top-bar-user {', '\n\t.top-bar-section {']) {
			expect(media).toBeGreaterThan(layout.indexOf(base));
		}
	});

	it('E: the two sides of the top bar keep a gap', () => {
		expect(rule(css, '\n.top-bar')).toContain('gap:');
	});

	it('E: the top bar never wraps; the player name truncates', () => {
		// Newline + one tab: the base rules, not the same selectors inside a media query.
		expect(rule(layout, '\n\t.top-bar-name')).toContain('white-space: nowrap');
		expect(rule(layout, '\n\t.top-bar-user')).toContain('text-overflow: ellipsis');
		expect(rule(layout, '\n\t.top-bar-signout')).toContain('white-space: nowrap');
	});
});
