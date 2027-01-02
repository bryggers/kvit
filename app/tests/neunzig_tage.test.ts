/** „Neu“ läuft nicht voll: Nach neunzig Tagen gilt etwas von selbst als gesehen. */
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { person_aufnehmen } from '#lib/server/auth';
import { benutzer, dokument, gesehen, merker } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { lesemodus_setzen } from '#lib/server/lesemodus';
import { anmelden } from '#lib/server/live';
import { metriken_text } from '#lib/server/metriken';
import { umfang_setzen } from '#lib/server/umfang';
import type { Dok, Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

const TAG = 86_400_000;
const vor = (tage: number) => new Date(Date.now() - tage * TAG);
let w: Welt;
let anna: dok.Person;
let ben: dok.Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	[anna, ben] = [await person('anna'), await person('ben')];
	await db.update(benutzer).set({ angelegtAm: vor(400) });
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
});
afterAll(welt_aus);

const ablegen = async (mehr: Partial<Dok> = {}) => {
	const d = w.ablegen({ absender: 'Gemeinde', art: 'Brief', title: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', added: new Date(Date.now() - 5 * 60_000).toISOString(), ...mehr });
	await dok.aufnehmen();
	await db.update(dokument).set({ stand: 'gelesen', zahlweise: 'keine' }).where(eq(dokument.id, d.id));
	return d;
};
/** Als stünde es schon so lange in „Neu“. */
const seit_tagen = (d: Dok, tage: number) => db.update(dokument).set({ neuSeit: vor(tage) }).where(eq(dokument.id, d.id));
const nur_offenes = async (p: dok.Person) => (await db.update(benutzer).set({ umfang: 'offen' }).where(eq(benutzer.id, p.id)).returning())[0];
const neu = async (p: dok.Person) => (await dok.neue(p)).map((x) => x.d.id);
const haken = async (d: Dok) => (await db.select().from(gesehen).where(eq(gesehen.dokumentId, d.id))).map((g) => g.benutzerId).sort();
const beide = () => [anna.id, ben.id].sort();
/** Der Lauf, der einmal je Stunde alles ansieht. Nie in derselben Millisekunde wie der davor, sonst hielte Kvit für unterwegs, was der am Eingang änderte. */
const stuendlich = async () => (await new Promise((r) => setTimeout(r, 5)), await dok.nachziehen(true));

test('erst nach neunzig Tagen, dann für beide, und in Paperless ist der Posteingang leer', async () => {
	const [jung, alt] = [await ablegen(), await ablegen()];
	await seit_tagen(jung, 89.9);
	await seit_tagen(alt, 90.1);
	let gehoert = 0;
	const ab = anmelden(() => void gehoert++);
	await dok.nachziehen();
	expect([await neu(anna), gehoert]).toEqual([[alt.id, jung.id], 0]);
	await stuendlich();
	ab();
	expect([await neu(anna), await neu(ben), await haken(alt), await haken(jung), gehoert > 0]).toEqual([[jung.id], [jung.id], beide(), [], true]);
	expect([alt.tags, jung.tags].map((t) => t.length > 0)).toEqual([false, true]);
	expect((await dok.zahlen(anna)).neu).toBe(1);
});

test('im Lesemodus gealterte Dokumente bleiben nach der Freigabe im Posteingang', async () => {
	const d = await ablegen();
	await seit_tagen(d, 91);
	lesemodus_setzen(true);
	try {
		await stuendlich();
		expect(await haken(d)).toEqual(beide());
	} finally {
		lesemodus_setzen(false);
	}
	await stuendlich();
	expect(d.tags).toEqual([2]);
});

test('eine Überweisung bleibt offen, und ihre Mitteilung bleibt liegen', async () => {
	const d = await ablegen();
	await db.update(dokument).set({ aufgabe: 'ueberweisen', stand: 'gelesen' }).where(eq(dokument.id, d.id));
	await seit_tagen(d, 200);
	await stuendlich();
	expect([await neu(anna), (await dok.offene(anna)).map((x) => x.id), await dok.gueltige(anna)]).toEqual([[], [d.id], [d.id]]);
});

test('was schon lange in Paperless lag, als Kvit es kennenlernte, ist deshalb nicht alt', async () => {
	const d = await ablegen({ added: vor(180).toISOString() });
	await stuendlich();
	expect(await neu(anna)).toEqual([d.id]);
});

test('wer schon abgehakt hat, behält seinen Haken von damals', async () => {
	const d = await ablegen();
	const damals = new Date('2026-10-01T10:00:00Z');
	await dok.gesehen_setzen([d.id], true, anna, damals);
	await seit_tagen(d, 100);
	await stuendlich();
	const l = await db.select().from(gesehen);
	expect([l.length, l.find((g) => g.benutzerId === anna.id)?.am]).toEqual([2, damals]);
});

test('in Paperless zurückgelegt, ist es wieder neu und bleibt es', async () => {
	const d = await ablegen();
	const eingang = [...d.tags];
	await seit_tagen(d, 100);
	await stuendlich();
	expect([await neu(anna), d.tags]).toEqual([[], []]);
	await stuendlich();
	d.tags = eingang;
	await stuendlich();
	await stuendlich();
	expect([await neu(anna), await neu(ben), d.tags]).toEqual([[d.id], [d.id], eingang]);
});

test('nimmt jemand den Haken zurück, steht es wieder da, und nur bei ihm', async () => {
	const d = await ablegen();
	await seit_tagen(d, 100);
	await stuendlich();
	await dok.gesehen_setzen([d.id], false, anna);
	await stuendlich();
	expect([await neu(anna), await neu(ben)]).toEqual([[d.id], []]);
});

test('darf jemand es erst jetzt sehen, ist es für ihn neu', async () => {
	const d = await ablegen({ owner: 4 });
	await seit_tagen(d, 100);
	await stuendlich();
	expect([await neu(anna), await haken(d)]).toEqual([[], [ben.id]]);
	d.owner = null;
	await stuendlich();
	await stuendlich();
	expect([await neu(anna), await neu(ben)]).toEqual([[d.id], []]);
});

test('wer erst nach langer Zeit wieder alles will, findet höchstens neunzig Tage vor', async () => {
	await umfang_setzen(ben.id, 'offen');
	const [alt, jung] = [await ablegen(), await ablegen()];
	await seit_tagen(alt, 200);
	await seit_tagen(jung, 80);
	await stuendlich();
	await umfang_setzen(ben.id, 'alles');
	await stuendlich();
	const [p] = await db.select().from(benutzer).where(eq(benutzer.id, ben.id));
	expect(await neu(p)).toEqual([jung.id]);
});

test('was für niemanden neu ist, bleibt in Paperless im Posteingang', async () => {
	const d = await ablegen();
	const eingang = [...d.tags];
	// Beide bekommen erst seit eben alles: Was davor kam, geht sie nichts an.
	await db.update(benutzer).set({ neuAb: new Date() });
	await seit_tagen(d, 100);
	await stuendlich();
	expect([await haken(d), d.tags]).toEqual([[], eingang]);
});

test('was Kvit nicht lesen konnte oder nicht versteht, bleibt stehen, bis es jemand ansieht', async () => {
	const [nie, unklar, von_frueher] = [await ablegen(), await ablegen(), await ablegen()];
	await db.update(dokument).set({ zahlweise: null }).where(eq(dokument.id, von_frueher.id));
	await seit_tagen(von_frueher, 100);
	await db.update(dokument).set({ stand: 'ungelesen', zahlweise: null }).where(eq(dokument.id, nie.id));
	await db.update(dokument).set({ zahlweise: 'unklar' }).where(eq(dokument.id, unklar.id));
	await seit_tagen(nie, 100);
	await seit_tagen(unklar, 100);
	await stuendlich();
	expect([await neu(anna), nie.tags.length, unklar.tags.length]).toEqual([[unklar.id, nie.id], 1, 1]);
	// Daran hängt der Alarm „Kvit liest nicht“.
	expect(await metriken_text()).toContain('kvit_dokumente{stand="ungelesen"} 1');
});

test('bekommt ein alter Brief erst jetzt eine Aufgabe, ist er für den neu, der nur Offenes bekommt', async () => {
	const p = await nur_offenes(ben);
	const d = await ablegen();
	await dok.gesehen_setzen([d.id], true, anna);
	await seit_tagen(d, 120);
	expect(await neu(p)).toEqual([]);
	await dok.wieder_oeffnen(d.id, anna);
	await dok.erledigen(d.id, 'getan', anna);
	await stuendlich();
	expect(await neu(p)).toEqual([d.id]);
});

test('erst beim zweiten Lesen eine Überweisung: auch dann', async () => {
	const p = await nur_offenes(ben);
	const d = await ablegen({ content: 'Verein\nBitte überweisen Sie den Betrag auf unser Konto.\nGesamtbetrag 60,00 EUR\nIBAN DE02120300000000202051', fund: { kurz: 'Beitrag', zahlweise: 'ueberweisen', betrag: 60, betrag_wortlaut: '60,00 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen Sie den Betrag auf unser Konto.', faellig: null, frist_tage: null, frist_wortlaut: null, empfaenger: 'Verein', iban: 'DE02120300000000202051', bic: null, zweck: null, antwort: null } });
	await db.update(dokument).set({ stand: 'ungelesen' }).where(eq(dokument.id, d.id));
	await seit_tagen(d, 120);
	await dok.neu_lesen(d.id);
	await stuendlich();
	expect(await neu(p)).toEqual([d.id]);
	// Noch einmal gelesen ändert sich nichts mehr daran, auch die Frist nicht.
	await seit_tagen(d, 100);
	await dok.neu_lesen(d.id);
	await stuendlich();
	expect(await neu(p)).toEqual([]);
});

test('„Noch einmal lesen“ bemerkt den neuen Besitzer zuerst: für den, der es jetzt sehen darf, ist es neu', async () => {
	const d = await ablegen({ owner: 4 });
	await seit_tagen(d, 100);
	await stuendlich();
	d.owner = null;
	await dok.neu_lesen(d.id);
	await stuendlich();
	expect(await neu(anna)).toEqual([d.id]);
});

test('rückt eine Kopie nach, beginnt es für sie von vorn', async () => {
	const p = await nur_offenes(ben);
	const [original, kopie] = [await ablegen(), await ablegen()];
	await db.update(dokument).set({ aufgabe: 'ueberweisen', betrag: 60 }).where(eq(dokument.id, original.id));
	await db.update(dokument).set({ doppeltVon: original.id, betrag: 60 }).where(eq(dokument.id, kopie.id));
	await seit_tagen(original, 100);
	await seit_tagen(kopie, 100);
	await stuendlich();
	w.dokumente.splice(w.dokumente.indexOf(original), 1);
	await stuendlich();
	await stuendlich();
	expect(await neu(p)).toEqual([kopie.id]);
});

test('meldet sich die erste Person erst nach Monaten an, steht alles neunzig Tage da', async () => {
	await db.delete(benutzer);
	const d = await ablegen();
	await seit_tagen(d, 100);
	const cara = await person_aufnehmen({ sub: 'cara', benutzername: 'cara', anzeigename: 'Cara Muster', email: null, bild_url: null });
	await stuendlich();
	expect(await neu(cara)).toEqual([d.id]);
	await db.update(benutzer).set({ angelegtAm: vor(91) });
	await stuendlich();
	expect(await neu(cara)).toEqual([]);
});

test('passt der Anmeldename erst jetzt zum Konto in Paperless, ist dessen Post neu', async () => {
	// Beim Anbieter hieß er bisher anders als in Paperless.
	w.konten = [...w.konten.filter((k) => k.username !== 'ben'), { id: 5, username: 'Bernd' }];
	const [seins, von_allen] = [await ablegen({ owner: 5 }), await ablegen()];
	await seit_tagen(seins, 100);
	await seit_tagen(von_allen, 100);
	const b = await person_aufnehmen({ sub: 'ben', benutzername: 'bernd', anzeigename: 'Bernd Muster', email: null, bild_url: null });
	await stuendlich();
	expect([await neu(b), await neu(anna)]).toEqual([[seins.id], []]);
	// Sich noch einmal anmelden ändert daran nichts.
	await seit_tagen(seins, 100);
	await person_aufnehmen({ sub: 'ben', benutzername: 'bernd', anzeigename: 'Bernd Muster', email: null, bild_url: null });
	await stuendlich();
	expect(await neu(b)).toEqual([]);
});

test('Tage, an denen Kvit stand, zählen nicht mit', async () => {
	await stuendlich();
	const [knapp, laengst, frisch] = [await ablegen(), await ablegen(), await ablegen()];
	await seit_tagen(knapp, 100);
	await seit_tagen(laengst, 195);
	// Vor hundert Tagen angehalten, eben wieder gestartet.
	const letzter = (tage: number) => db.update(merker).set({ wert: vor(tage).toISOString() }).where(eq(merker.name, 'altes_abgehakt'));
	await letzter(100);
	await stuendlich();
	expect(await neu(anna)).toEqual([frisch.id, knapp.id]);
	const alter = async (d: Dok) => (Date.now() - (await db.select().from(dokument).where(eq(dokument.id, d.id)))[0].neuSeit.getTime()) / TAG;
	const tage = async (d: Dok) => Math.round((await alter(d)) * 10) / 10;
	expect([await tage(knapp), await tage(laengst), (await alter(frisch)) >= 0]).toEqual([0, 95, true]);
	// Beim nächsten Lauf nicht noch einmal, und ein Neustart zählt nicht.
	await stuendlich();
	expect(await tage(laengst)).toBe(95);
	await letzter(0.9);
	await stuendlich();
	expect(await tage(laengst)).toBe(95);
});

test('scheitert es bei der zweiten Person, ist auch bei der ersten nichts geschehen, und der Rest läuft weiter', async () => {
	const d = await ablegen();
	await seit_tagen(d, 100);
	await db.execute(sql.raw(`create or replace function nein() returns trigger language plpgsql as $$ begin if new.benutzer_id = '${ben.id}' then raise exception 'Verbindung weg'; end if; return new; end $$`));
	await db.execute(sql`create trigger nein before insert on gesehen for each row execute function nein()`);
	const laut = vi.spyOn(console, 'error').mockImplementation(() => {});
	d.title = 'Anderer Titel';
	let gehoert = 0;
	const ab = anmelden(() => void gehoert++);
	await stuendlich();
	expect([await haken(d), gehoert, laut.mock.calls.length]).toEqual([[], 1, 1]);
	laut.mockRestore();
	await db.execute(sql`drop trigger nein on gesehen`);
	await stuendlich();
	ab();
	expect([await haken(d), gehoert]).toEqual([beide(), 2]);
});

test('ein Haken, den es so nicht gibt, lässt die Frist in Ruhe', async () => {
	const d = await ablegen();
	await seit_tagen(d, 100);
	await dok.gesehen_setzen([d.id], false, anna, new Date('2026-10-01T10:00:00Z'));
	await stuendlich();
	expect(await neu(anna)).toEqual([]);
});
