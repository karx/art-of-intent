/**
 * Docs lint — keeps the knowledge garden honest.
 *
 *   node scripts/docs-lint.mjs
 *
 * Rules: frontmatter on everything under docs/, no BOM, no mojibake, no broken
 * relative links, and every doc listed in its index.
 */

import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const KEYS = ['published', 'title', 'tags', 'description', 'date', 'layer', 'maturity', 'para'];
// UTF-8 punctuation that was read as Windows-1252 and saved again.
const MOJIBAKE = /â€|â†|â”|Ã[\u0080-¿]|ï»¿/;
const INLINE_CODE = /`[^`\n]*`/g;
const FENCE = /```[\s\S]*?```/g;

function frontmatterOk(text) {
    const match = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
    return !!match && KEYS.every((key) => new RegExp(`^${key}:`, 'm').test(match[1]));
}

function relativeLinks(text) {
    const prose = text.replace(FENCE, '').replace(INLINE_CODE, '');
    return [...prose.matchAll(/\]\(([^)\s]+)\)/g)]
        .map((m) => m[1].split('#')[0])
        .filter((url) => url && !/^[a-z][a-z0-9+.-]*:/i.test(url));
}

const resolveFrom = (file, url) => path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURI(url)));

/** Which index must list a doc; null when none does. */
function indexFor(file) {
    if (!file.startsWith('docs/') || file === 'docs/README.md') return null;
    if (file === 'docs/archives/INDEX.md') return 'docs/README.md';
    return file.startsWith('docs/archives/') ? 'docs/archives/INDEX.md' : 'docs/README.md';
}

/**
 * @param {Map<string, string>} files - repo-relative path → content
 * @param {(p: string) => boolean} [exists] - for link targets that are not markdown
 */
export function lintDocs(files, exists = () => false) {
    const problems = [];
    const add = (file, rule, detail) => problems.push({ file, rule, detail });
    const listed = new Map();
    for (const [file, text] of files) {
        listed.set(file, new Set(relativeLinks(text).map((url) => resolveFrom(file, url))));
    }

    for (const [file, raw] of files) {
        const text = raw.replace(/^﻿/, '');
        if (raw !== text) add(file, 'bom');
        if (file.startsWith('docs/') && !frontmatterOk(text)) add(file, 'frontmatter');
        if (MOJIBAKE.test(text.replace(/(?<!`)`[^`\n]+`(?!`)/g, ''))) add(file, 'mojibake');
        for (const url of relativeLinks(text)) {
            const target = resolveFrom(file, url);
            if (!files.has(target) && !exists(target)) add(file, 'link', url);
        }
        const index = indexFor(file);
        if (index && !listed.get(index)?.has(file)) add(file, 'unindexed', index);
    }
    return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const names = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.md'])
        .toString().trim().split('\n').filter((f) => existsSync(f));
    const problems = lintDocs(new Map(names.map((f) => [f, readFileSync(f, 'utf8')])), existsSync);
    for (const p of problems) console.log(`${p.file}: ${p.rule}${p.detail ? ` (${p.detail})` : ''}`);
    const tally = problems.reduce((t, p) => ({ ...t, [p.rule]: (t[p.rule] ?? 0) + 1 }), {});
    console.log(`${names.length} markdown files, ${problems.length} problems`, tally);
    process.exitCode = problems.length ? 1 : 0;
}
