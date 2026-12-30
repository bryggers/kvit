/** Ein Paperless, in dem nie jemand den Eingang geleert hat: Was heute kommt, wartet nicht hinter dem, was dort seit Jahren liegt. */
import { afterAll, beforeEach, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { neue_melden } from '#lib/server/melden';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, postfach, welt_an, welt_aus } from './hilfe';

let w: Welt;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	await person('anna');
});
afterAll(welt_aus);

const vorhin = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const text = 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.';
const stand = async (id: number) => (await db.select({ stand: dokument.stand }).from(dokument).where(eq(dokument.id, id)))[0]?.stand;

test('erst das Neue, dann der alte Eingang', async () => {
	// Mehr, als Kvit in einem Lauf ansieht.
	const alte = Array.from({ length: 45 }, (_, i) => w.ablegen({ title: `Alt ${i}`, content: text, added: '2024-03-01T09:00:00Z' }));
	await dok.aufnehmen();
	const neu = w.ablegen({ title: 'Heute gescannt', content: text, added: vorhin(5) });
	await dok.aufnehmen();
	await dok.wartende_lesen();
	await neue_melden();
	expect(await stand(neu.id)).toBe('gelesen');
	expect(postfach).toHaveLength(1);
	expect(postfach[0].pfad).toBe(`/dokument/${neu.id}`);
	// Und der Rest kommt danach, ohne Mitteilung.
	expect(await stand(alte[0].id)).toBe('gelesen');
	expect(await stand(alte[44].id)).toBe('wartet');
	await dok.wartende_lesen();
	await neue_melden();
	expect(await stand(alte[44].id)).toBe('gelesen');
	expect(postfach).toHaveLength(1);
});

test('auch wenn die KI beim Neuen einmal hakt', async () => {
	Array.from({ length: 120 }, (_, i) => w.ablegen({ title: `Alt ${i}`, content: text, added: '2024-03-01T09:00:00Z' }));
	await dok.aufnehmen();
	const neu = w.ablegen({ title: 'Heute gescannt', content: `Heute gescannt. ${text}`, added: vorhin(5) });
	w.ki_stoerung = ({ text: t }) => (t.includes('Heute gescannt') ? 529 : undefined);
	await dok.aufnehmen();
	await dok.wartende_lesen();
	expect(await stand(neu.id)).toBe('wartet');
	w.ki_stoerung = undefined;
	await dok.wartende_lesen();
	expect(await stand(neu.id)).toBe('gelesen');
}, 30_000);

test('war beim Einrichten kein Guthaben da: Solange fragt Kvit sparsam nach, danach ist alles dran, auch das Junge', async () => {
	const alte = Array.from({ length: 60 }, (_, i) => w.ablegen({ title: `Alt ${i}`, content: text, added: '2024-03-01T09:00:00Z' }));
	const jung = w.ablegen({ title: 'Von voriger Woche', content: text, added: vorhin(5 * 24 * 60) });
	w.ki_stoerung = () => 400;
	await dok.aufnehmen();
	const in_min = (min: number) => new Date(Date.now() + min * 60_000);
	const versuche = async () => (await db.select({ v: dokument.versuche }).from(dokument)).reduce((n, x) => n + x.v, 0);
	const gelesen = () => db.$count(dokument, eq(dokument.stand, 'gelesen'));
	for (let min = 0; min < 5; min++) await dok.wartende_lesen(in_min(min));
	expect(await versuche()).toBe(61);
	for (let min = 65; min < 75; min++) await dok.wartende_lesen(in_min(min));
	expect(await versuche()).toBe(71);
	w.ki_stoerung = undefined;
	for (let min = 75; min < 79; min++) await dok.wartende_lesen(in_min(min));
	expect(await gelesen()).toBe(61);
	expect([await stand(jung.id), await stand(alte[59].id)]).toEqual(['gelesen', 'gelesen']);
}, 30_000);
