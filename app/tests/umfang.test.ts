/** „Was du mitbekommst“: Umschalten hakt nichts ab. Wer zurückschaltet, findet „Neu“ wieder so vor, wie es war. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, dokument } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { POST as push_einstellen } from '../src/routes/push/einstellen/+server';
import type { Dok, Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: dok.Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	anna = await person('anna');
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
});
afterAll(welt_aus);

const TAG = 86_400_000;
const vor = (tage: number) => new Date(Date.now() - tage * TAG);
/** Ein gelesenes Dokument, mit `zu_tun` eine offene Überweisung. */
const ablegen = async (tage = 0, zu_tun = false): Promise<Dok> => {
	const d = w.ablegen({ absender: 'Gemeinde', art: 'Brief', title: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', added: vor(tage).toISOString() });
	await dok.aufnehmen();
	await db.update(dokument).set({ stand: 'gelesen', ...(zu_tun ? { aufgabe: 'ueberweisen', zahlweise: 'ueberweisen' } : { zahlweise: 'keine' }) }).where(eq(dokument.id, d.id));
	return d;
};
/** Wie jede Anfrage liest auch der Test die Person frisch. */
const jetzt = async (p: dok.Person): Promise<dok.Person> => (await db.select().from(benutzer).where(eq(benutzer.id, p.id)))[0];
const neu = async (p: dok.Person) => (await dok.neue(await jetzt(p))).map((x) => x.d.id).sort((a, b) => a - b);
/** Der Tipp in den Einstellungen. */
async function umschalten(p: dok.Person, umfang: 'alles' | 'offen') {
	const request = new Request('https://kvit.test/push/einstellen', { method: 'POST', body: JSON.stringify({ umfang }) });
	expect((await push_einstellen({ locals: { benutzer: await jetzt(p) }, request } as never)).status).toBe(200);
}
/** Die zweite Person: bekommt zunächst nur Offenes und fängt mit ihrer ersten Anmeldung an (auth.ts › person_aufnehmen). */
async function zweite(tage: number): Promise<dok.Person> {
	const ben = await person('ben', 'offen');
	await db.update(benutzer).set({ neuAb: vor(tage), angelegtAm: vor(tage) }).where(eq(benutzer.id, ben.id));
	return jetzt(ben);
}

describe('Hin und wieder zurück', () => {
	test('was noch keinen Haken hat, steht danach wieder unter „Neu“', async () => {
		const [alt, abgehakt, rechnung, frisch] = [await ablegen(20), await ablegen(3), await ablegen(2, true), await ablegen()];
		await dok.gesehen_setzen([abgehakt.id], true, anna);
		const vorher = await neu(anna);
		expect(vorher).toEqual([alt.id, rechnung.id, frisch.id]);

		await umschalten(anna, 'offen');
		expect(await neu(anna)).toEqual([rechnung.id]);
		await umschalten(anna, 'alles');
		expect(await neu(anna)).toEqual(vorher);
		const p = await jetzt(anna);
		expect([(await dok.zahlen(p)).neu, await dok.ist_gesehen(alt.id, p), await dok.ist_gesehen(abgehakt.id, p)]).toEqual([3, false, true]);
	});

	test('auch, was inzwischen kam, und so oft man will', async () => {
		const alle = [await ablegen(1)];
		for (let i = 0; i < 3; i++) {
			await umschalten(anna, 'offen');
			alle.push(await ablegen());
			await umschalten(anna, 'alles');
		}
		expect(await neu(anna)).toEqual(alle.map((d) => d.id));
	});

	test('dieselbe Wahl noch einmal ändert nichts, auch von zwei Geräten zugleich', async () => {
		const d = await ablegen(1);
		await umschalten(anna, 'alles');
		expect(await neu(anna)).toEqual([d.id]);
		await umschalten(anna, 'offen');
		await Promise.all([umschalten(anna, 'alles'), umschalten(anna, 'alles')]);
		expect(await neu(anna)).toEqual([d.id]);
	});

	test('in Paperless bleibt es im Posteingang, bis jemand es abhakt', async () => {
		const d = await ablegen();
		const eingang = [...d.tags];
		await umschalten(anna, 'offen');
		await dok.nachziehen(true);
		await umschalten(anna, 'alles');
		await dok.nachziehen(true);
		expect([eingang.length, d.tags]).toEqual([1, eingang]);
		await dok.gesehen_setzen([d.id], true, await jetzt(anna));
		expect([d.tags, await neu(anna)]).toEqual([[], []]);
	});
});

describe('Zum ersten Mal alles', () => {
	test('was schon unter „Neu“ steht, bleibt, und vom Übrigen kommt nur, was ab jetzt kommt', async () => {
		const ben = await zweite(30);
		const [zu_alt, brief, offen, abgehakt] = [await ablegen(40, true), await ablegen(20), await ablegen(10, true), await ablegen(5, true)];
		await dok.gesehen_setzen([abgehakt.id], true, ben);
		expect(await neu(ben)).toEqual([offen.id]);
		await umschalten(ben, 'alles');
		expect(await neu(ben)).toEqual([offen.id]);
		const frisch = await ablegen();
		expect(await neu(ben)).toEqual([offen.id, frisch.id]);
		// Danach verliert auch Ben durch Umschalten nichts mehr.
		await umschalten(ben, 'offen');
		expect(await neu(ben)).toEqual([offen.id]);
		await umschalten(ben, 'alles');
		expect(await neu(ben)).toEqual([offen.id, frisch.id]);
		expect(await neu(anna)).toEqual([zu_alt, brief, offen, abgehakt, frisch].map((d) => d.id));
	});

	test('ist an einem alten Brief erst jetzt etwas zu tun, steht er auch da', async () => {
		const ben = await zweite(30);
		const brief = await ablegen(20);
		await umschalten(ben, 'alles');
		expect(await neu(ben)).toEqual([]);
		await dok.wieder_oeffnen(brief.id, anna);
		expect(await neu(ben)).toEqual([brief.id]);
	});

	test('der Posteingang in Paperless wartet auf beide, aber nur bei dem, was beide vor sich haben', async () => {
		const ben = await zweite(30);
		const [brief, rechnung] = [await ablegen(20), await ablegen(10, true)];
		await umschalten(ben, 'alles');
		await dok.gesehen_setzen([brief.id, rechnung.id], true, anna);
		expect([brief.tags.length, rechnung.tags.length]).toEqual([0, 1]);
		await dok.gesehen_setzen([rechnung.id], true, await jetzt(ben));
		expect(rechnung.tags).toEqual([]);
	});
});
