/**
 * Zwei Personen tippen, der Abgleich läuft, Paperless trödelt und lehnt ab
 * und zu ab, alles in zufälliger, aber wiederholbarer Reihenfolge. Am Ende
 * muss gelten, was die beiden zuletzt wollten, hier und in Paperless.
 */
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, gesehen } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, type Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

let w: Welt;
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterAll(welt_aus);

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const zufall = (s: number) => () => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s / 0x7fffffff);
const tag = (n: number) => tag_schluessel(new Date(Date.now() + n * 86_400_000));
let nr = 0;
const rechnung = () => {
	const zweck = `RE-${3000 + ++nr}`;
	return w.ablegen({
		absender: 'Lüders', art: 'Rechnung', title: `Rechnung ${zweck}`, added: new Date(Date.now() - 300_000).toISOString(),
		content: `Lüders\nRechnung ${zweck}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck }
	});
};
/** Zwei Personen, `n` gelesene Rechnungen, danach ist das Netz langsam und stört in einem Teil der Fälle. */
async function anfang(saat: number, n: number, stoerung: number) {
	await leeren();
	w = await welt_an();
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
	const personen = [await person('anna'), await person('ben')];
	const belege = Array.from({ length: n }, rechnung);
	for (const schritt of [dok.aufnehmen, dok.nachziehen, dok.wartende_lesen]) await schritt();
	const z = zufall(saat);
	w.unterwegs = () => pause(z() * 6);
	w.stoerung = (weg) => (weg.includes('bulk_edit') && z() < stoerung ? 503 : undefined);
	return { personen, belege, z };
}
const ruhe = () => {
	w.unterwegs = w.stoerung = undefined;
	return pause(3);
};

test.each([['ohne', 0], ['mit', 0.25]])('Haken von zwei Personen gegen den Abgleich, %s Störung', async (_, stoerung) => {
	for (let saat = 1; saat <= 15; saat++) {
		const { personen, belege, z } = await anfang(saat * 7919, 3, stoerung);
		const zuletzt = new Map<string, boolean>();
		let fertig = false;
		const abgleich = (async () => {
			while (!fertig) await dok.nachziehen().catch(() => {});
		})();
		await Promise.all(
			personen.map(async (p) => {
				for (let i = 0; i < 5; i++) {
					await pause(z() * 10);
					const [d, an] = [belege[Math.floor(z() * belege.length)], z() < 0.6];
					zuletzt.set(`${p.id}/${d.id}`, an);
					await dok.gesehen_setzen([d.id], an, p);
				}
			})
		);
		fertig = true;
		await abgleich;
		await ruhe();
		for (let i = 0; i < 2; i++) await dok.nachziehen();
		for (const d of belege) {
			const soll = personen.filter((p) => zuletzt.get(`${p.id}/${d.id}`)).map((p) => p.id);
			const ist = (await db.select().from(gesehen).where(eq(gesehen.dokumentId, d.id))).map((x) => x.benutzerId);
			expect(ist.sort(), `Saat ${saat}, Dokument ${d.id}`).toEqual(soll.sort());
			expect(d.tags, `Saat ${saat}, Eingang von ${d.id}`).toEqual(soll.length === 2 ? [] : [2]);
		}
	}
}, 60_000);

test('abhaken, zurücknehmen und berichtigen: Die Felder in Paperless stimmen am Ende', async () => {
	for (let saat = 1; saat <= 25; saat++) {
		const { personen, belege: [d], z } = await anfang(saat * 104729, 1, 0.2);
		await Promise.all(
			personen.map(async (p) => {
				for (let i = 0; i < 4; i++) {
					await pause(z() * 15);
					const x = z();
					if (x < 0.35) await dok.berichtigen(d.id, z() < 0.5 ? { betrag: Math.round(z() * 9000) / 100 + 1 } : { faellig: tag(3 + Math.floor(z() * 30)) }, p);
					else if (x < 0.65) await dok.erledigen(d.id, z() < 0.5 ? 'getan' : 'unnoetig', p);
					else if (x < 0.9) await dok.wieder_oeffnen(d.id, p);
					else await dok.felder_nachholen().catch(() => {});
				}
			})
		);
		await ruhe();
		for (let i = 0; i < 2; i++) await dok.felder_nachholen();
		const [e] = await db.select().from(dokument).where(eq(dokument.id, d.id));
		const dort = Object.fromEntries(d.custom_fields.map((f) => [w.felder.find((x) => x.id === f.field)!.name, f.value]));
		expect(dort['Betrag'], `Saat ${saat}`).toBe(`EUR${e.betrag!.toFixed(2)}`);
		expect(dort['Erledigt am'], `Saat ${saat}`).toBe(e.erledigtAls === 'getan' ? tag(0) : undefined);
		if (!e.erledigtAm) expect(dort['Fällig am'], `Saat ${saat}`).toBe(e.faellig);
	}
}, 60_000);
