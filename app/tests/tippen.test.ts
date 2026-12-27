/** Der zweite Tipp auf denselben Knopf (lib/tippen.ts). */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gelesen, nachfragen } from '#lib/tippen';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('„Wirklich trennen?“', () => {
	it('hat nicht gelesen, wer doppelt tippt', () => {
		expect(nachfragen()).toBe(true);
		for (const ms of [0, 120, 250, 200]) {
			vi.advanceTimersByTime(ms);
			expect(gelesen()).toBe(false);
		}
		vi.advanceTimersByTime(50);
		expect(gelesen()).toBe(true);
	});

	it('fragt überall, wo es dasteht, ob es schon zu lesen war', () => {
		const quellen = (readdirSync('src', { recursive: true }) as string[]).filter((x) => x.endsWith('.svelte')).map((x) => ({ x, text: readFileSync(`src/${x}`, 'utf8') }));
		const zweistufig = quellen.filter(({ text }) => /'Wirklich[^']*\?'/.test(text));
		expect(zweistufig.length).toBeGreaterThan(0);
		expect(zweistufig.filter(({ text }) => !/nachfragen\(\)/.test(text) || !/gelesen\(\)/.test(text)).map(({ x }) => x)).toEqual([]);
	});
});
