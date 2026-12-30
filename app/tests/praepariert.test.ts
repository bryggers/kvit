/**
 * Belege, die jemand mit Absicht gebaut hat. Sie kommen ohne Zutun herein, als Anhang einer Mail, und Kvit liest sie von selbst: Keiner davon
 * darf den Server aufhalten, und eine gefälschte Rechnung soll auch mit etwas Vorarbeit auffallen.
 */
import { deflateSync } from 'node:zlib';
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { pruefen } from '#lib/server/lesen/pruefen';
import { nach_regel } from '#lib/server/lesen/regeln';
import { betraege_finden, glatt } from '#lib/server/lesen/text';
import { fuer_qr, mit_original_pdf } from '#lib/server/seiten';
import { fundstelle } from '#lib/server/suche';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, type Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

let w: Welt;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	await person('anna');
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
});
afterEach(() => void vi.restoreAllMocks());
afterAll(welt_aus);

const alles = async () => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen(new Date());
};
const zeile = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const dauer = (tun: () => unknown) => {
	const ab = performance.now();
	tun();
	return performance.now() - ab;
};

describe('Ein Text, der die Regeln beschäftigt', () => {
	const LASTSCHRIFT = 'Gesamt Brutto 12,34\nWir ziehen den Rechnungsbetrag per SEPA-Lastschrift\n';
	const wie_ki = (t: string) => pruefen({ kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 12.34, faellig: null, zweck: null, wortlaut: {} } as never, t, { tag: '2026-12-01', heute: '2026-12-02', gelesenMit: 'ki' });
	// Doppelt so lang hieß früher viermal so lange: Bei dieser Länge waren es Minuten.
	test.each<[string, string, (t: string) => unknown]>([
		['eine endlose Domain', 'a.', (t) => nach_regel(glatt(LASTSCHRIFT + t), '2026-12-01')],
		['eine endlose Zahl', ' 111', betraege_finden],
		['lauter offene Klammern', 'zahlung (paypal ', (t) => wie_ki(glatt(t))]
	])('%s', (_, muster, tun) => {
		expect(dauer(() => tun(muster.repeat(400_000 / muster.length)))).toBeLessThan(5000);
	}, 60_000);

	test('mit fünf Megabyte im Anhang ist Kvit gleich fertig, und der nächste Beleg kommt dran', async () => {
		const d = w.ablegen({ title: 'anhang.txt', content: LASTSCHRIFT + 'a.'.repeat(2_500_000), added: new Date(Date.now() - 300_000).toISOString() });
		const ab = performance.now();
		await alles();
		// Früher waren es Stunden. Auf einem vollen Rechner dauert es Sekunden.
		expect(performance.now() - ab).toBeLessThan(30_000);
		expect(await zeile(d.id)).toMatchObject({ gelesenMit: expect.any(String) });
	}, 60_000);
});

/** Eine Seite mit einem schwarzen Bild von `kante` mal `kante` Punkten. Gepackt ist es immer rund ein Kilobyte. */
function pdf_mit_bild(kante: number): Uint8Array {
	const bild = deflateSync(deflateSync(Buffer.alloc(Math.ceil(kante / 8) * kante), { level: 9 }), { level: 9 });
	const inhalt = Buffer.from('q 500 0 0 700 40 40 cm /B Do Q');
	const teile: Buffer[] = [Buffer.from('%PDF-1.5\n')];
	const orte: number[] = [];
	const objekt = (kopf: string, strom?: Buffer) => {
		orte.push(Buffer.concat(teile).length);
		teile.push(Buffer.from(`${orte.length} 0 obj\n${kopf}\n`), ...(strom ? [Buffer.from('stream\n'), strom, Buffer.from('\nendstream\n')] : []), Buffer.from('endobj\n'));
	};
	objekt('<< /Type /Catalog /Pages 2 0 R >>');
	objekt('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
	objekt('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << /B 5 0 R >> >> >>');
	objekt(`<< /Length ${inhalt.length} >>`, inhalt);
	objekt(`<< /Type /XObject /Subtype /Image /Width ${kante} /Height ${kante} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter [/FlateDecode /FlateDecode] /Length ${bild.length} >>`, bild);
	const ab = Buffer.concat(teile).length;
	teile.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${orte.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${ab}\n%%EOF`));
	return new Uint8Array(Buffer.concat(teile));
}

test('Ein PDF von einem Kilobyte mit einem riesigen Bild darin: Es wird nicht erst ausgepackt', async () => {
	const mitte = async (kante: number) => {
		const pdf = pdf_mit_bild(kante);
		expect(pdf.length).toBeLessThan(2000);
		const { data, width, height } = await mit_original_pdf(pdf, (p) => fuer_qr(p, 1));
		return data[4 * (width * Math.floor(height / 2) + Math.floor(width / 2))];
	};
	expect(await mitte(1000)).toBe(0);
	// 70 Millionen Punkte, so viele hat ein A3-Blatt mit 600 dpi. Mehr hat kaum ein echter Scan.
	expect(await mitte(8370)).toBe(0);
	expect(await mitte(9000)).toBe(255);
});

test('Stürzt Kvit dreimal beim selben Dokument ab, liest es das nicht mehr und sagt es', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const d = w.ablegen({ title: 'Bombe', content: 'Rechnung über 12,34 EUR. Bitte überweisen Sie den Betrag bis zum Monatsende.', added: new Date(Date.now() - 300_000).toISOString() });
	await dok.aufnehmen();
	await dok.nachziehen();
	// So steht es da, wenn der Rechner den Dienst mittendrin beendet hat. Zweimal versucht es Kvit danach noch.
	await dok.merken(`liest_${d.id}`, '2');
	await dok.wartende_lesen(new Date());
	expect((await zeile(d.id)).gelesenMit).not.toBe('regel:abgebrochen');
	expect(await dok.merker_lesen(`liest_${d.id}`)).toBeNull();
	await dok.merken(`liest_${d.id}`, '3');
	await db.update(dokument).set({ stand: 'wartet', gelesenMit: null }).where(eq(dokument.id, d.id));
	await dok.wartende_lesen(new Date());
	expect(await zeile(d.id)).toMatchObject({ stand: 'gelesen', gelesenMit: 'regel:abgebrochen', zweifel: [expect.stringContaining('nicht zu Ende lesen')] });
	expect(await dok.wartende_lesen(new Date())).toBe(0);
});

test('Ein dicker Vertrag hält die Suche nicht auf', () => {
	const satz = 'Der  Mieter\n zahlt € 12,00 je Größe. ';
	const text = satz.repeat(500_000 / satz.length) + 'Hier steht die Kaution.';
	expect(dauer(() => expect(fundstelle(text, ['kaution'])?.some((f) => f.fett && f.text === 'Kaution')).toBe(true))).toBeLessThan(2000);
});

describe('Die Warnung vor einer anderen IBAN', () => {
	const tag = (n: number) => tag_schluessel(new Date(Date.now() + n * 86_400_000));
	const vom_stadtwerk = (titel: string, iban: string, vor_tagen: number, mehr: { rechnung?: boolean; created?: string } = {}) =>
		w.ablegen({
			absender: 'Stadtwerke Muster',
			art: mehr.rechnung === false ? 'Brief' : 'Rechnung',
			title: titel,
			added: new Date(Date.now() - (vor_tagen ? vor_tagen * 1440 : 5) * 60_000).toISOString(),
			created: mehr.created ?? tag(-vor_tagen),
			content: `Stadtwerke Muster\n${titel}\nEndbetrag 41,00 EUR\nIBAN ${iban}`,
			fund: mehr.rechnung === false ? { ...LEER, kurz: titel } : { ...LEER, kurz: titel, zahlweise: 'ueberweisen', betrag: 41, betrag_wortlaut: '41,00 EUR', waehrung: 'EUR', faellig: tag(9), empfaenger: 'Stadtwerke Muster', iban, zweck: titel }
		});
	const stand = async (id: number) => (await zeile(id)).ibanVergleich;
	const echte = async () => {
		for (const t of [80, 50, 30]) vom_stadtwerk(`Abschlag vor ${t} Tagen`, IBANS.feger, t);
		await alles();
	};

	test('eine zweite Fälschung macht die erste nicht echt', async () => {
		await echte();
		const erste = vom_stadtwerk('Nachzahlung', IBANS.tier, 3);
		await alles();
		const zweite = vom_stadtwerk('Abschlag', IBANS.tier, 0);
		await alles();
		expect([await stand(erste.id), await stand(zweite.id)]).toEqual(['anders', 'anders']);
	});

	test('ein Brief vorweg auch nicht, egal welches Datum darauf steht', async () => {
		await echte();
		vom_stadtwerk('Neue Bankverbindung', IBANS.tier, 5, { rechnung: false, created: tag(-300) });
		await alles();
		const d = vom_stadtwerk('Nachzahlung', IBANS.tier, 0);
		await alles();
		expect(await stand(d.id)).toBe('anders');
	});

	test('gehören die echten nur einer Person und die gefälschte allen, warnt Kvit trotzdem', async () => {
		await echte();
		for (const d of w.dokumente.filter((d) => d.title.startsWith('Abschlag vor'))) d.owner = 3;
		const d = vom_stadtwerk('Nachzahlung', IBANS.tier, 0);
		await alles();
		expect(await zeile(d.id)).toMatchObject({ ibanVergleich: 'anders', ibanZuletzt: null });
	});

	test('kommt dieselbe Rechnung mit zwei Konten, verdeckt die erste die zweite nicht, und beide sagen es', async () => {
		const mail = vom_stadtwerk('Rechnung RE-4711', IBANS.tier, 2);
		await alles();
		const brief = vom_stadtwerk('Rechnung RE-4711', IBANS.feger, 0);
		await alles();
		for (const d of [mail, brief]) expect(await zeile(d.id)).toMatchObject({ aufgabe: 'ueberweisen', doppeltVon: null, zweifel: expect.arrayContaining([expect.stringContaining('kam zweimal, mit verschiedenen Bankverbindungen')]) });
		// Noch einmal genau dieselbe ist weiter nur eine Kopie.
		const kopie = vom_stadtwerk('Rechnung RE-4711', IBANS.feger, 0);
		await alles();
		expect(await zeile(kopie.id)).toMatchObject({ aufgabe: null, doppeltVon: brief.id });
	});

	test('ein echter Wechsel der Bank gilt nach ein paar Wochen, und zwei neue Rechnungen in einer Woche passen zueinander', async () => {
		await echte();
		vom_stadtwerk('Erster Abschlag aufs neue Konto', IBANS.tier, 28);
		await alles();
		const danach = vom_stadtwerk('Zweiter Abschlag', IBANS.tier, 0);
		await alles();
		expect(await stand(danach.id)).toBe('gleich');
	});

	test('von einem neuen Absender genügt auch eine von letzter Woche', async () => {
		vom_stadtwerk('Erste Rechnung', IBANS.glanz, 6);
		await alles();
		const zweite = vom_stadtwerk('Zweite Rechnung', IBANS.glanz, 0);
		await alles();
		expect(await stand(zweite.id)).toBe('gleich');
	});
});
