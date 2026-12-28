/** Ein Filter gilt sofort, auch wenn die Liste dazu noch unterwegs ist (lib/eingrenzen.svelte.ts). */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { OHNE_FILTER, type Filter } from '#lib/ablage';

let hin: { adresse: string; fertig: () => void; gescheitert: () => void }[];
vi.mock('$app/navigation', () => ({ goto: (adresse: string) => new Promise<void>((ja, nein) => hin.push({ adresse, fertig: ja, gescheitert: () => nein(new Error('weg')) })) }));
beforeEach(() => {
	hin = [];
	vi.resetModules();
	vi.stubGlobal('$state', Object.assign(<T>(w: T) => w, { raw: <T>(w: T) => w }));
});
afterEach(() => vi.unstubAllGlobals());

const papier = (id: number) => ({ id, name: 'Becker', unter: `Rechnung ${id}` });
async function aufbauen() {
	const [{ Eingrenzen }, { auswahl }] = [await import('#lib/eingrenzen.svelte'), await import('#lib/auswahl.svelte')];
	const da = { filter: OHNE_FILTER as Filter, gewaehlt: {} };
	return { da, auswahl, grenzen: new Eingrenzen(() => da, (f) => `/ablage?zeit=${f.zeit ?? ''}&thema=${f.thema ?? ''}`) };
}
const atmen = () => new Promise((r) => setImmediate(r));

test('der zweite Tipp nimmt den ersten mit, auch wenn der noch lädt', async () => {
	const { grenzen } = await aufbauen();
	const erster = grenzen.waehlen('zeit', { wert: '2026', name: '2026' });
	const zweiter = grenzen.waehlen('thema', { wert: '10', name: 'Haus' });
	expect([grenzen.unterwegs, grenzen.filter.zeit, grenzen.gewaehlt.thema]).toEqual([true, '2026', 'Haus']);
	expect(hin.map((h) => h.adresse)).toEqual(['/ablage?zeit=2026&thema=', '/ablage?zeit=2026&thema=10']);
	for (const h of hin) h.fertig();
	expect([await erster, await zweiter, grenzen.unterwegs]).toEqual([false, true, false]);
});

test('solange die alte Liste noch dasteht, lässt sich daraus nichts mehr auswählen', async () => {
	const { grenzen, auswahl } = await aufbauen();
	auswahl.beginnen();
	auswahl.umschalten(papier(1));
	expect(auswahl.zahl).toBe(1);
	void grenzen.waehlen('zeit', { wert: '2025', name: '2025' });
	expect(auswahl.zahl).toBe(0);
	auswahl.umschalten(papier(2));
	expect(auswahl.zahl).toBe(0);
	// Mit einem zweiten Tipp gilt erst dessen Liste.
	const danach = grenzen.waehlen('zeit', { wert: '2024', name: '2024' });
	hin[0].fertig();
	await atmen();
	auswahl.umschalten(papier(2));
	expect(auswahl.zahl).toBe(0);
	// Auch wenn keine Antwort kommt, geht es danach weiter.
	hin[1].gescheitert();
	await danach;
	auswahl.umschalten(papier(3));
	expect([...auswahl.dokumente.keys()]).toEqual([3]);
});

test('„Alle“ wartet, bis die Liste dasteht, die gilt', async () => {
	const { grenzen, auswahl } = await aufbauen();
	auswahl.beginnen();
	const wann: string[] = [];
	await auswahl.bereit();
	const wechsel = grenzen.waehlen('zeit', { wert: '2025', name: '2025' }).then(() => wann.push('Liste da'));
	const alle = auswahl.bereit().then(() => wann.push('Alle'));
	await atmen();
	expect(wann).toEqual([]);
	hin[0].fertig();
	await Promise.all([wechsel, alle]);
	expect(wann.sort()).toEqual(['Alle', 'Liste da']);
});
