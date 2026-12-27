/** Seitenbilder (lib/bild.ts): Was spät kommt, blendet ein, und nichts bleibt unsichtbar. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nachholen } from '#lib/bild';

function bild(mehr: { complete?: boolean; naturalWidth?: number } = {}) {
	const hoert: Record<string, () => void> = {};
	const stil: { opacity?: string; removeProperty: (k: 'opacity') => void } = { removeProperty: (k) => void delete stil[k] };
	return { complete: false, naturalWidth: 0, ...mehr, style: stil, animate: vi.fn(), decode: () => Promise.resolve(), setAttribute: vi.fn(), getAttribute: () => '/bild/1', addEventListener: (a: string, f: () => void) => void (hoert[a] = f), removeEventListener: () => {}, sagt: (a: string) => hoert[a]() };
}
const an = (b: ReturnType<typeof bild>) => nachholen(b as unknown as HTMLImageElement);
const ruhe = () => vi.advanceTimersByTimeAsync(0);
let html: { dataset: Record<string, string> };
beforeEach(() => {
	html = { dataset: {} };
	vi.useFakeTimers();
	vi.stubGlobal('document', { documentElement: html });
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('Ein Seitenbild', () => {
	it.each([['spät, dann blendet es ein', 300, {}, 1], ['gleich, dann steht es da', 20, {}, 0], ['beim Hineinfahren, das bringt es schon mit', 300, { fahrt: 'beleg' }, 0]] as const)('kommt %s', async (_, ms, marken, mal) => {
		Object.assign(html.dataset, marken);
		const b = bild();
		an(b);
		expect(b.style.opacity).toBe('0');
		vi.advanceTimersByTime(ms);
		b.sagt('load');
		await ruhe();
		expect([b.style.opacity, b.animate.mock.calls.length]).toEqual([undefined, mal]);
	});
	it('ist schon da: Nichts rührt es an', () => {
		const b = bild({ complete: true, naturalWidth: 800 });
		an(b);
		expect(b.style.opacity).toBeUndefined();
	});
	it('kommt nicht: Statt einer unsichtbaren Stelle steht da, dass etwas fehlt, und es versucht es noch einmal', () => {
		const b = bild();
		an(b);
		b.sagt('error');
		expect(b.style.opacity).toBeUndefined();
		vi.advanceTimersByTime(2000);
		expect(b.setAttribute).toHaveBeenCalledWith('src', '/bild/1');
	});
	it('lässt sich nicht vorab lesen: Zu sehen ist es trotzdem', async () => {
		const b = bild();
		b.decode = () => Promise.reject(new Error('EncodingError'));
		an(b);
		b.sagt('load');
		await ruhe();
		expect(b.style.opacity).toBeUndefined();
	});
});
