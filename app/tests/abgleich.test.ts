/** Der minütliche Abgleich mit Paperless: Was sich dort ändert, kommt hier an, und offene Seiten erfahren davon. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, gesehen } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { anmelden } from '#lib/server/live';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, type Dok, type Welt } from '../werkzeuge/probewelt/welt';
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

const vorhin = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const tag = (n: number) => tag_schluessel(new Date(Date.now() + n * 86_400_000));
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const alles = async () => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen();
};
/** Wie oft offene Seiten währenddessen „bitte neu laden“ hören. */
async function gemeldet(tun: () => Promise<unknown>): Promise<number> {
	let n = 0;
	const ab = anmelden(() => void n++);
	await tun();
	ab();
	return n;
}
const brief = (mehr: Partial<Dok> = {}) => w.ablegen({ absender: 'Gemeinde', art: 'Brief', title: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', added: vorhin(5), ...mehr });

describe('In Paperless geändert', () => {
	test.each([
		['Titel', (d: Dok) => (d.title = 'Neuer Titel'), { titel: 'Neuer Titel' }],
		['Absender', (d: Dok) => (d.correspondent = w.absender.push({ id: 77, name: 'Stadtwerke' }) && 77), { absender: 'Stadtwerke' }],
		['Art', (d: Dok) => (d.document_type = 4), { art: 'Bescheid' }],
		['Datum', (d: Dok) => (d.created = '2026-11-02'), { datum: '2026-11-02' }],
		['Besitzer', (d: Dok) => (d.owner = 4), { besitzer: 'ben' }]
	])('%s kommt nach, und offene Seiten erfahren es', async (_, aendern, erwartet) => {
		const d = brief();
		await alles();
		expect(await gemeldet(dok.nachziehen)).toBe(0);
		aendern(d);
		expect(await gemeldet(dok.nachziehen)).toBe(1);
		expect(await von(d.id)).toMatchObject(erwartet);
		expect(await gemeldet(dok.nachziehen)).toBe(0);
	});

	test('der Eingang zählt auch bei einem Beleg, der schon Wochen daliegt', async () => {
		const d = brief();
		await alles();
		await db.update(dokument).set({ hinzugefuegtAm: new Date(Date.now() - 40 * 86_400_000) });
		d.tags = [];
		expect(await gemeldet(dok.nachziehen)).toBe(1);
		expect(await von(d.id)).toMatchObject({ eingang: false });
		expect((await db.select().from(gesehen)).map((g) => g.benutzerId)).toEqual([anna.id]);
	});

	test('was der Abgleich vor dem Aufnehmen sieht, nimmt er nicht still weg', async () => {
		// Zwischen den beiden Schritten eines Laufs kommt etwas dazu.
		const d = brief();
		await dok.nachziehen();
		expect(await von(d.id)).toBeUndefined();
		await dok.aufnehmen();
		expect((await von(d.id)).gemeldetAm).toBeNull();
		// Dasselbe mit einer Nummer, die unter der höchsten bekannten liegt.
		const spaet = brief({ id: d.id + 1 });
		w.dokumente.pop();
		brief({ id: d.id + 2 });
		await dok.aufnehmen();
		w.dokumente.push(spaet);
		await dok.nachziehen();
		expect(await von(spaet.id)).toBeUndefined();
		await dok.aufnehmen();
		expect((await von(spaet.id)).gemeldetAm).toBeNull();
	});

	test('verliert Kvits Konto den Superuser, vergisst es nichts, was einer Person gehört', async () => {
		const [ihrer, von_allen] = [brief({ owner: 3 }), brief()];
		await alles();
		await db.insert(gesehen).values({ dokumentId: ihrer.id, benutzerId: anna.id });
		w.rechte = ['view_uisettings', 'view_document'];
		await dok.nachziehen(true);
		expect([(await von(ihrer.id))?.id, (await von(von_allen.id))?.id]).toEqual([ihrer.id, von_allen.id]);
		expect(await db.select().from(gesehen)).toHaveLength(1);
		// Auch nicht, während Kvit es noch einmal lesen will.
		await db.update(dokument).set({ stand: 'wartet' }).where(eq(dokument.id, ihrer.id));
		await dok.wartende_lesen(new Date(Date.now() + 3_600_000));
		expect((await von(ihrer.id))?.versuche).toBe(1);
		// Was niemandem gehörte und weg ist, ist auch dann weg.
		w.dokumente = w.dokumente.filter((d) => d.id !== von_allen.id);
		await dok.nachziehen(true);
		expect([(await von(ihrer.id))?.id, (await von(von_allen.id))?.id]).toEqual([ihrer.id, undefined]);
		// Mit Superuser weiß es Kvit wieder sicher.
		w.rechte = undefined;
		w.dokumente = w.dokumente.filter((d) => d.id !== ihrer.id);
		await dok.nachziehen(true);
		expect(await von(ihrer.id)).toBeUndefined();
	});

	test('ohne Superuser kommt nicht an, was jemand hochlädt: Beim vollen Lauf merkt Kvit es, auch wenn nichts fehlt', async () => {
		brief();
		await alles();
		await dok.nachziehen(true);
		expect(dok.kein_superuser()).toBe(false);
		w.rechte = ['view_uisettings', 'view_document'];
		// Dazwischen fragt es nicht jede Minute danach.
		await dok.nachziehen();
		expect(dok.kein_superuser()).toBe(false);
		await dok.nachziehen(true);
		expect(dok.kein_superuser()).toBe(true);
		w.rechte = undefined;
		await dok.nachziehen(true);
		expect(dok.kein_superuser()).toBe(false);
		// Ein Aussetzer sagt nichts über das Konto.
		w.stoerung = (weg) => (weg.includes('/api/ui_settings/') ? 503 : undefined);
		await dok.nachziehen(true);
		w.stoerung = undefined;
		expect(dok.kein_superuser()).toBe(false);
	});

	test('steht in Paperless schon „Erledigt am“, ist es hier auch nicht mehr offen, etwa nach dem Zurückspielen einer Sicherung', async () => {
		const [bezahlt, wieder] = [1, 2].map((n) =>
			w.ablegen({
				absender: 'Lüders', art: 'Rechnung', title: `Rechnung ${n}`, added: vorhin(5), content: `Lüders\nRechnung ${n}\nEndbetrag 5${n},00 EUR\nIBAN ${IBANS.feger}`,
				fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 50 + n, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', iban: IBANS.feger, zweck: `R${n}` }
			})
		);
		await alles();
		expect(await gemeldet(dok.nachziehen)).toBe(0);
		for (const d of [bezahlt, wieder]) await dok.erledigen(d.id, 'getan', anna);
		// Der Stand von vorher, wie ihn eine Sicherung zurückbringt.
		await db.update(dokument).set({ erledigtAm: null, erledigtVon: null, erledigtAls: null, erledigtGemeldet: false, dranVon: anna.id, dranSeit: new Date() });
		expect(await gemeldet(dok.nachziehen)).toBe(1);
		expect(await von(bezahlt.id)).toMatchObject({ erledigtAls: 'getan', erledigtVon: null, erledigtGemeldet: true, dranVon: null });
		expect(tag_schluessel((await von(bezahlt.id)).erledigtAm!)).toBe(tag(0));
		// Wer es wieder öffnet, meint es so, auch wenn Paperless gerade nicht zuhört und Kvit danach neu startet.
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? 400 : undefined);
		await dok.wieder_oeffnen(wieder.id, anna);
		await dok.nachziehen();
		expect((await von(wieder.id)).erledigtAm).toBeNull();
		w.stoerung = undefined;
	});

	test('ein Beleg von vor Kvit, zurück im Eingang, kommt still dazu', async () => {
		w.dokumente[0].tags = [2];
		expect(await gemeldet(dok.nachziehen)).toBe(1);
		expect((await von(w.dokumente[0].id)).gemeldetAm).not.toBeNull();
	});
});

describe('Dieselbe Rechnung oder nicht', () => {
	const rechnung = (zweck: string | null, mehr: Partial<Dok> & { absender?: string } = {}) =>
		w.ablegen({
			absender: 'Lüders', art: 'Rechnung', title: `Rechnung ${zweck} ${w.dokumente.length}`, added: vorhin(5),
			content: `Lüders\nRechnung ${zweck ?? ''}\nEndbetrag 53,13 EUR\nIBAN ${IBANS.feger}`,
			fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', iban: IBANS.feger, zweck },
			...mehr
		});
	const kopie = async (a: Dok, b: Dok) => (await alles(), (await von(b.id)).doppeltVon === a.id);

	test('gleiche Nummer und fast derselbe Tag: ja', async () => expect(await kopie(rechnung('RE-1001', { created: tag(-6) }), rechnung('RE-1001'))).toBe(true));
	test('gleiche Nummer, eine Woche später: nein, so kommt auch die Gemüsekiste', async () => expect(await kopie(rechnung('KD-1001', { created: tag(-7) }), rechnung('KD-1001'))).toBe(false));
	test('andere Nummer: nein, auch am selben Tag', async () => expect(await kopie(rechnung('RE-1001'), rechnung('RE-1002'))).toBe(false));
	test('eine Nummer war nicht zu lesen: ja bei gleichem Absender und Tag', async () => expect(await kopie(rechnung('RE-1001'), rechnung(null))).toBe(true));
	test('eine Nummer war nicht zu lesen, anderer Tag: nein', async () => expect(await kopie(rechnung('RE-1001', { created: tag(-1) }), rechnung(null))).toBe(false));
	test('eine Nummer war nicht zu lesen, anderer Absender: nein', async () => expect(await kopie(rechnung('RE-1001'), rechnung(null, { absender: 'Glanz' }))).toBe(false));
	test('anderer Betrag: nein', async () => {
		const b = rechnung('RE-1001', { content: `Lüders RE-1001 Endbetrag 44,00 EUR IBAN ${IBANS.feger}` });
		b.fund = { ...b.fund!, betrag: 44 };
		expect(await kopie(rechnung('RE-1001'), b)).toBe(false);
	});
});

test('wer gerade überweist, das sehen offene Seiten sofort', async () => {
	const d = brief();
	await alles();
	expect(await gemeldet(() => dok.dran(d.id, anna))).toBe(0);
	await dok.wieder_oeffnen(d.id, anna);
	expect(await gemeldet(() => dok.dran(d.id, anna))).toBe(1);
});
