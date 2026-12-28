/**
 * Der Ereigniskanal und die Nummern der Meldungen (`lib/server/live.ts`): Was
 * gemeldet ist, muss in den Daten stehen, die eine Seite danach lädt, sonst
 * hielte sie sich für aktuell und ließe eine Änderung aus (lib/nachlader.ts).
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as dok from '#lib/server/dokumente';
import { anmelden, ereignisstrom, live_nummer, live_stand, melden } from '#lib/server/live';
import { load as rahmen } from '../src/routes/+layout.server';
import { load as ablage } from '../src/routes/ablage/+page.server';
import { load as ausgaben } from '../src/routes/ausgaben/+page.server';
import { load as suche } from '../src/routes/suche/+page.server';
import { load as beleg } from '../src/routes/dokument/[id]/+page.server';
import { load as neu } from '../src/routes/neu/+page.server';
import { load as offen } from '../src/routes/offen/+page.server';
import { leeren, person, welt_an, welt_aus } from './hilfe';
import type { Welt } from '../werkzeuge/probewelt/welt';

let w: Welt;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	await dok.aufnehmen();
});
afterAll(welt_aus);

const zugang = { wem: null, gilt: async () => true };
/** Liest den Strom Ereignis für Ereignis. */
function zuhoeren() {
	const halt = new AbortController();
	const leser = ereignisstrom(halt.signal, zugang, () => ({ name: 'aenderung', daten: { stand: live_stand() } })).body!.getReader();
	const text = new TextDecoder();
	let rest = '';
	return {
		async naechstes(): Promise<{ art: string; stand: number }> {
			for (;;) {
				const ende = rest.indexOf('\n\n');
				if (ende < 0) {
					rest += text.decode((await leser.read()).value);
					continue;
				}
				const block = rest.slice(0, ende);
				rest = rest.slice(ende + 2);
				const art = block.match(/^event: (.+)$/m)?.[1];
				if (art) return { art, stand: (JSON.parse(block.match(/^data: (.+)$/m)![1]) as { stand: number }).stand };
			}
		},
		zu: () => halt.abort()
	};
}
const anfrage = (benutzer: dok.Person) => ({ locals: { benutzer }, depends: () => {}, cookies: { get: () => undefined }, url: new URL('https://kvit.test/neu') }) as never;

test('sagt beim Verbinden, wie weit er ist, und nennt bei jeder Änderung die nächste Nummer', async () => {
	const vorher = live_stand();
	const s = zuhoeren();
	expect(await s.naechstes()).toEqual({ art: 'stand', stand: vorher });
	melden();
	melden();
	expect([await s.naechstes(), await s.naechstes()]).toEqual([{ art: 'aenderung', stand: vorher + 1 }, { art: 'aenderung', stand: vorher + 2 }]);
	s.zu();
});

test('nennt zu jeder Nummer, welcher Lauf des Servers zählt: Nach einem Neustart ist es ein anderer', async () => {
	const { stand, lauf } = live_nummer();
	expect([stand, lauf]).toEqual([live_stand(), expect.stringMatching(/^[0-9a-f]{8}$/)]);
	melden();
	expect(live_nummer()).toEqual({ stand: stand + 1, lauf });
	vi.resetModules();
	const neustart = await import('#lib/server/live');
	expect(neustart.live_nummer().lauf).not.toBe(lauf);
	expect(neustart.live_nummer().stand).toBeGreaterThan(stand);
});

describe('Die Nummer in den Daten', () => {
	test('wird vor der Datenbank gelesen: Ändert sich währenddessen etwas, gilt es als noch nicht enthalten', async () => {
		const anna = await person('anna');
		const vorher = live_stand();
		const daten = rahmen(anfrage(anna)) as Promise<{ stand: number; lauf: string }>;
		melden();
		expect(await daten).toMatchObject({ stand: vorher, lauf: live_nummer().lauf });
	});

	test('nennt auch jede Seite für sich: Beim Blättern lädt nur sie, der Rahmen bleibt', async () => {
		await leeren();
		w = await welt_an();
		const anna = await person('anna');
		const altes = w.ablegen({ title: 'Von vor Kvit', content: 'alt', tags: [], added: '2020-01-01T09:00:00Z' });
		await dok.aufnehmen();
		const neues = w.ablegen({ title: 'Rechnung', content: 'Rechnung', tags: [] });
		await dok.aufnehmen();
		const seite = (load: (e: never) => unknown, mehr = {}) => async () => {
			const vorher = live_stand();
			const daten = load({ ...(anfrage(anna) as object), ...mehr } as never) as Promise<{ seite_stand?: number }>;
			melden();
			return ((await daten).seite_stand ?? NaN) - vorher;
		};
		for (const [name, laden] of Object.entries({ neu: seite(neu), offen: seite(offen), erledigt: seite(offen, { url: new URL('https://kvit.test/offen?ansicht=erledigt') }), ablage: seite(ablage), beleg: seite(beleg, { params: { id: String(neues.id) } }), 'alter Beleg': seite(beleg, { params: { id: String(altes.id) } }), ausgaben: seite(ausgaben), suche: seite(suche, { url: new URL('https://kvit.test/suche?q=rechnung') }) })) expect(await laden(), name).toBe(0);
	});

	test('jede Meldung kommt erst, wenn die Änderung in der Datenbank steht: Wer dann lädt, sieht sie', async () => {
		const anna = await person('anna');
		const d = w.ablegen({ title: 'Rechnung', content: 'Rechnung', tags: [] });
		await dok.aufnehmen();
		type Liste = { dokumente: { id: number }[] };
		expect(((await neu(anfrage(anna))) as Liste).dokumente.map((x) => x.id)).toContain(d.id);
		/** Was eine Seite vorfindet, die sofort auf die Meldung hin lädt. */
		const gesehen: Promise<{ stand: number; da: boolean; nummer: number }>[] = [];
		const weghoeren = anmelden(() => {
			const nummer = live_stand();
			gesehen.push(Promise.all([rahmen(anfrage(anna)) as Promise<{ stand: number }>, neu(anfrage(anna)) as Promise<Liste>]).then(([r, l]) => ({ stand: r.stand, da: l.dokumente.some((x) => x.id === d.id), nummer })));
		});
		await dok.gesehen_setzen([d.id], true, anna);
		await dok.gesehen_setzen([d.id], false, anna);
		weghoeren();
		const [erst, dann] = await Promise.all(gesehen);
		expect([erst.da, dann.da]).toEqual([false, true]);
		for (const x of [erst, dann]) expect(x.stand).toBe(x.nummer);
	});
});
