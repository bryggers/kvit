/**
 * Wege, auf denen eine Rechnung still aus „Offen“ verschwand, doppelt dort
 * stand oder jemand nach dem Bezahlen noch „Bitte überweisen“ las. Alle aus
 * der zweiten Durchsicht, jeder für sich nachgestellt. Die Zufallsläufe dazu
 * stehen in ablaeufe.test.ts.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, gesehen } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { BEDENKZEIT_MS, erinnern, erledigte_melden, neue_melden, STAPEL_RUHE_MS } from '#lib/server/melden';
import { pruefen } from '#lib/server/lesen/pruefen';
import { lesemodus_setzen } from '#lib/server/lesemodus';
import { stammdaten } from '#lib/server/paperless';
import { tag_mit_monat } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, type Dok, type Welt } from '../werkzeuge/probewelt/welt';
import { an, leeren, person, postfach, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: dok.Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	anna = await person('anna');
	w.ablegen({ title: 'Bestand', content: 'alt', tags: [], added: '2026-01-01T09:00:00Z' });
	await dok.aufnehmen();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	lesemodus_setzen(false);
});
afterAll(welt_aus);

const STUNDE = 3600_000;
const nach = (ms: number) => new Date(Date.now() + ms);
const vorhin = (min: number) => nach(-min * 60_000).toISOString();
const tag = (n: number) => tag_schluessel(nach(n * 24 * STUNDE));
const alles = async (jetzt = new Date()) => {
	await dok.aufnehmen().catch(() => 0);
	await dok.nachziehen().catch(() => 0);
	await dok.wartende_lesen(jetzt).catch(() => 0);
	await neue_melden(jetzt);
	await dok.felder_nachholen().catch(() => 0);
};
const am = (zeit: string) => (vi.useFakeTimers({ toFake: ['Date'] }), vi.setSystemTime(zeit));
let nr = 0;
const rechnung = (mehr: Record<string, unknown> = {}, fund: Record<string, unknown> = {}, zweck: string | null = `RE-${5000 + ++nr}`) =>
	w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: `Rechnung ${zweck} ${++nr}`, created: tag(0), added: vorhin(5),
		content: `Schornsteinfeger Lüders\nRechnung ${zweck}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck, ...fund },
		...mehr
	});
const mahnung = (zweck: string, mehr = {}) => rechnung({ title: `Zahlungserinnerung ${zweck} ${++nr}`, ...mehr }, { kurz: 'Zahlungserinnerung' }, zweck);
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const offen = async (p = anna) => (await dok.offene(p)).map((d) => d.id);
const loeschen = (d: Dok) => void (w.dokumente = w.dokumente.filter((x) => x.id !== d.id));
const felder = (d: Dok) => Object.fromEntries(d.custom_fields.map((f) => [w.felder.find((x) => x.id === f.field)!.name, f.value]));
const haken = async (id: number) => (await db.select().from(gesehen).where(eq(gesehen.dokumentId, id))).map((x) => x.benutzerId);
const paar = async (mehr1: Record<string, unknown> = {}, mehr2: Record<string, unknown> = {}, zweck = `RE-${8000 + ++nr}`) => {
	const erste = rechnung(mehr1, {}, zweck);
	await alles();
	const zweite = rechnung(mehr2, {}, zweck);
	await alles();
	expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
	return { erste, zweite };
};

describe('„Noch einmal lesen“ wartet auf Paperless, und jemand entscheidet selbst', () => {
	test('„Muss ich noch überweisen“ gilt auch nach dem nächsten Lauf', async () => {
		const d = rechnung({}, { zahlweise: 'unklar' });
		await alles();
		expect(await offen()).toEqual([]);
		w.gestoert = true;
		expect(await dok.neu_lesen(d.id)).toBe(false);
		await dok.wieder_oeffnen(d.id, anna);
		expect(await offen()).toEqual([d.id]);
		w.gestoert = false;
		await alles();
		expect(await offen()).toEqual([d.id]);
	});
	test('ein berichtigter Betrag und eine berichtigte Frist ebenso', async () => {
		const d = rechnung();
		await alles();
		w.gestoert = true;
		await dok.neu_lesen(d.id);
		await dok.berichtigen(d.id, { betrag: 40, faellig: tag(3) }, anna);
		w.gestoert = false;
		await alles();
		expect(await von(d.id)).toMatchObject({ betrag: 40, faellig: tag(3) });
	});
});

describe('Von Hand unter „Offen“, wieder unklar gelesen', () => {
	test('bleibt es dort', async () => {
		const d = rechnung({}, { zahlweise: 'unklar' });
		await alles();
		await dok.wieder_oeffnen(d.id, anna);
		await dok.neu_lesen(d.id);
		expect(await offen()).toEqual([d.id]);
	});
});

describe('Der Tag, an dem der Beleg kam, verschiebt sich nicht', () => {
	test('zweimal „Noch einmal lesen“ nach Wochen: Sie wird dadurch nicht zu alt', async () => {
		am('2026-11-05T10:00:00Z');
		const d = rechnung({ created: '2026-11-03', added: '2026-11-05T09:50:00Z' }, { zahlweise: 'unklar', frist_tage: 14 });
		await alles();
		expect(await offen()).toEqual([]);
		vi.setSystemTime('2026-12-23T10:00:00Z');
		d.fund = { ...d.fund!, zahlweise: 'ueberweisen' };
		await dok.neu_lesen(d.id);
		expect(await offen()).toEqual([d.id]);
		await alles();
		vi.setSystemTime('2026-12-24T10:00:00Z');
		await dok.neu_lesen(d.id);
		expect(await offen()).toEqual([d.id]);
	});
	test('auch nicht, wenn eine Kopie dabei für sich steht', async () => {
		am('2026-11-05T10:00:00Z');
		const erste = rechnung({ created: '2026-11-03', added: '2026-11-05T09:50:00Z' }, { frist_tage: 14 }, 'RE-1001');
		await alles();
		const zweite = rechnung({ created: '2026-11-03', added: '2026-11-05T09:50:00Z' }, { frist_tage: 14 }, 'RE-1001');
		await alles();
		expect(await von(zweite.id)).toMatchObject({ doppeltVon: erste.id });
		vi.setSystemTime('2026-12-23T10:00:00Z');
		zweite.fund = { ...zweite.fund!, zweck: 'RE-1002' };
		zweite.content = zweite.content.replace('RE-1001', 'RE-1002');
		await dok.neu_lesen(zweite.id);
		expect(await offen()).toEqual([erste.id, zweite.id]);
		await alles();
		vi.setSystemTime('2026-12-24T10:00:00Z');
		await dok.neu_lesen(zweite.id);
		expect(await offen()).toEqual([erste.id, zweite.id]);
	});
});

describe('Eine Kopie gehört nur zu etwas, das alle sehen', () => {
	beforeEach(async () => {
		w.konten.push({ id: 9, username: 'scanner' });
		await stammdaten(true);
	});
	test('das Original wird gelöscht, die älteste Kopie gehört einem Konto, das hier niemand ist', async () => {
		const erste = rechnung({}, {}, 'RE-4100');
		await alles();
		const fremd = rechnung({ owner: 9 }, {}, 'RE-4100');
		const zweite = rechnung({}, {}, 'RE-4100');
		await alles();
		expect([(await von(fremd.id)).doppeltVon, (await von(zweite.id)).doppeltVon]).toEqual([erste.id, erste.id]);
		loeschen(erste);
		await alles();
		expect(await offen()).toEqual([zweite.id]);
	});
	test('dasselbe mit einer Kopie, die der anderen Person gehört', async () => {
		const ben = await person('ben', 'offen');
		const erste = rechnung({}, {}, 'RE-4200');
		await alles();
		rechnung({ owner: 3 }, {}, 'RE-4200');
		const zweite = rechnung({}, {}, 'RE-4200');
		await alles();
		loeschen(erste);
		await alles();
		expect(await offen(ben)).toEqual([zweite.id]);
	});
	test('es rückt die Rechnung nach, nicht die Mahnung, und die Mahnung gehört danach zu ihr', async () => {
		const erste = rechnung({ created: tag(-20) }, {}, 'RE-4300');
		await alles();
		const m = mahnung('RE-4300');
		await alles();
		const zweite = rechnung({ created: tag(-20) }, {}, 'RE-4300');
		await alles();
		expect([(await von(m.id)).doppeltVon, (await von(zweite.id)).doppeltVon]).toEqual([erste.id, erste.id]);
		loeschen(erste);
		await alles();
		expect(await offen()).toEqual([zweite.id]);
		expect((await von(m.id)).doppeltVon).toBe(zweite.id);
	});
	test('das Original wechselt in Paperless den Besitzer: Die Kopie, die alle sehen, steht für sich', async () => {
		const { erste, zweite } = await paar();
		erste.owner = 9;
		await alles();
		expect(await offen()).toEqual([zweite.id]);
	});
	test('nimmt Anna das Original für sich, behält Ben die zweite Fassung unter „Offen“', async () => {
		const ben = await person('ben', 'offen');
		const { erste, zweite } = await paar();
		erste.owner = 3;
		await alles();
		expect(await offen(ben)).toEqual([zweite.id]);
	});
	test('die Kopie gehörte Anna und wird für alle freigegeben, das Original gehört weiter Anna', async () => {
		const ben = await person('ben', 'offen');
		const { zweite } = await paar({ owner: 3 }, { owner: 3 });
		zweite.owner = null;
		await alles();
		expect(await offen(ben)).toEqual([zweite.id]);
	});
});

describe('Das Original ist nach dem neuen Lesen eine andere Aufgabe', () => {
	test('aus „überweisen“ wird „antworten“: Die Kopie steht wieder für sich', async () => {
		const { erste, zweite } = await paar();
		erste.content += `\nBitte bis ${tag(12).split('-').reverse().join('.')} anmelden`;
		erste.fund = { ...erste.fund!, zahlweise: 'keine', antwort: 'Zum Ausflug anmelden', faellig: tag(12), frist_tage: null };
		await dok.neu_lesen(erste.id);
		expect((await von(erste.id)).aufgabe).toBe('antworten');
		expect((await dok.offene(anna)).filter((d) => d.aufgabe === 'ueberweisen').map((d) => d.id)).toEqual([zweite.id]);
	});
});

describe('Zweimal gemahnt, nachdem bezahlt ist', () => {
	test('eine Mahnung, die beim ersten Lesen etwas zum Antworten schien, gehört danach trotzdem zur Rechnung', async () => {
		const r = rechnung({ title: 'Rechnung RE-6050' }, { zweck: 'RE-6050' });
		r.content = r.content.replace(/RE-\d+/g, 'RE-6050');
		const m = mahnung('RE-6050');
		const richtig = m.fund!;
		m.fund = { ...LEER, kurz: 'Zahlungserinnerung', antwort: 'Zahlen Sie bereits?', faellig: tag(5) };
		m.content += ` Antwort bis ${tag(5).split('-').reverse().join('.')}`;
		await alles();
		expect((await von(m.id)).aufgabe).toBe('antworten');
		m.fund = richtig;
		await dok.neu_lesen(m.id);
		expect(await von(m.id)).toMatchObject({ aufgabe: null, doppeltVon: r.id });
	});

	test('die zweite Fassung derselben Mahnung ist keine zweite Aufgabe', async () => {
		const erste = rechnung({ created: tag(-25) }, {}, 'RE-6100');
		await alles();
		await dok.erledigen(erste.id, 'getan', anna);
		const mail = mahnung('RE-6100');
		await alles();
		expect(await offen()).toEqual([mail.id]);
		mahnung('RE-6100');
		await alles();
		expect(await offen()).toEqual([mail.id]);
	});
});

describe('In Paperless bewegt', () => {
	test('aus dem Papierkorb zurück: Was abgehakt war, ist nicht wieder zu überweisen', async () => {
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		await dok.felder_nachholen();
		expect(felder(d)).toHaveProperty('Erledigt am');
		loeschen(d);
		await alles();
		expect(await von(d.id)).toBeUndefined();
		const vorher = postfach.length;
		w.dokumente.push(d);
		await alles();
		expect(await von(d.id)).toMatchObject({ aufgabe: 'ueberweisen', erledigtAls: 'getan', erledigtAm: expect.any(Date) });
		expect(await offen()).toEqual([]);
		expect(postfach.slice(vorher).filter((p) => /überweisen/i.test(p.text))).toEqual([]);
	});

	test('zwei haben dieselbe Rechnung, jeder nur für sich: Sehen eine davon alle, steht sie bei jedem einmal', async () => {
		const ben = await person('ben');
		const annas = rechnung({ owner: 3 }, {}, 'RE-6200');
		const bens = rechnung({ owner: 4 }, {}, 'RE-6200');
		await alles();
		expect([await offen(anna), await offen(ben)]).toEqual([[annas.id], [bens.id]]);
		bens.owner = null;
		await alles();
		expect([await offen(anna), await offen(ben)]).toEqual([[bens.id], [bens.id]]);
		// Nimmt er sie wieder an sich, hat sie ihre zurück.
		bens.owner = 4;
		await alles();
		expect([await offen(anna), await offen(ben)]).toEqual([[annas.id], [bens.id]]);
	});

	test('eine abgehakte Rechnung sehen jetzt alle: Bens Mahnung dazu bleibt offen', async () => {
		const ben = await person('ben');
		const annas = rechnung({ owner: 3, created: tag(-25) }, {}, 'RE-6300');
		await alles();
		await dok.erledigen(annas.id, 'getan', anna);
		const bens = mahnung('RE-6300', { owner: 4 });
		await alles();
		annas.owner = null;
		await alles();
		expect(await offen(ben)).toEqual([bens.id]);
	});

	test('Anna muss ihre nicht überweisen, weil Ben zahlt: Gibt sie sie für alle frei, bleibt seine offen', async () => {
		const ben = await person('ben');
		const annas = rechnung({ owner: 3 }, {}, 'RE-6400');
		const bens = rechnung({ owner: 4 }, {}, 'RE-6400');
		await alles();
		await dok.erledigen(annas.id, 'unnoetig', anna);
		annas.owner = null;
		await alles();
		expect(await offen(ben)).toEqual([bens.id]);
	});

	test('Ben hat Mail und Brief, Anna dieselbe Rechnung für alle: Fällt seine Mail weg, bleibt der Brief eine Kopie', async () => {
		const ben = await person('ben');
		const annas = rechnung({ owner: 3 }, {}, 'RE-6500');
		const mail = rechnung({ owner: 4 }, {}, 'RE-6500');
		await alles();
		const brief = rechnung({ owner: 4 }, {}, 'RE-6500');
		await alles();
		annas.owner = null;
		await alles();
		loeschen(mail);
		await alles();
		expect(await offen(ben)).toEqual([annas.id]);
		loeschen(annas);
		await alles();
		expect(await offen(ben)).toEqual([brief.id]);
	});

	test('von Hand unter „Offen“ gestellt, danach erst gelesen: Das alte „Erledigt am“ aus Paperless hakt es nicht wieder ab', async () => {
		lesemodus_setzen(true);
		w.felder.push({ id: 77, name: 'Erledigt am', data_type: 'date' });
		await stammdaten(true);
		const d = rechnung({ custom_fields: [{ field: 77, value: '2026-11-02' }] });
		w.stoerung = (weg) => (weg.includes('/v1/messages') ? 400 : undefined);
		await alles();
		expect(await von(d.id)).toMatchObject({ stand: 'ungelesen' });
		await dok.wieder_oeffnen(d.id, anna, null);
		w.stoerung = undefined;
		await alles(nach(2 * STUNDE));
		expect(await von(d.id)).toMatchObject({ stand: 'gelesen', erledigtAm: null });
		expect(await offen()).toEqual([d.id]);
	});
});

describe('Gleicher Zweck, anderer Absender, anderes Konto', () => {
	test('zwei Vereine, beide 60 € „Beitrag 2027“, ein Tag Abstand', async () => {
		const verein = (absender: string, iban: string, t: number) =>
			rechnung({ absender, created: tag(t), content: `${absender}\nMitgliedsbeitrag\nBeitrag 2027\nBetrag 60,00 EUR\nBitte überweisen\nIBAN ${iban}` }, { betrag: 60, iban, kurz: 'Mitgliedsbeitrag' }, 'Beitrag 2027');
		const turnen = verein('Turnverein', IBANS.feger, -1);
		await alles();
		const foerder = verein('Förderverein', IBANS.glanz, 0);
		await alles();
		expect(await offen()).toEqual([turnen.id, foerder.id]);
	});
});

describe('Betrag berichtigt, dann noch einmal gelesen', () => {
	test('die zweite Fassung bleibt eine Kopie', async () => {
		const { erste } = await paar();
		await dok.berichtigen(erste.id, { betrag: 40 }, anna);
		await dok.neu_lesen(erste.id);
		expect(await offen()).toEqual([erste.id]);
	});
});

describe('Mitteilungen und Abhaken im selben Moment', () => {
	test('Paperless trödelt bei der Frage nach dem Stapel: Nach „Anna hat überwiesen“ kommt nichts mehr', async () => {
		await person('ben', 'offen');
		const mail = rechnung();
		w.ablegen({ title: 'Scan', art: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', quelle: 'folder_consume', added: vorhin(5) });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		let einmal = true;
		w.unterwegs = async (weg) => {
			if (!weg.includes('consume_file') || !einmal) return;
			einmal = false;
			await dok.erledigen(mail.id, 'getan', anna);
			await erledigte_melden(nach(BEDENKZEIT_MS + 500));
		};
		await neue_melden();
		expect(an('ben').map((p) => p.text)).toEqual(['Anna hat überwiesen.']);
	});
	test('an eben Abgehaktes erinnert niemand mehr', async () => {
		await person('ben', 'offen');
		am('2026-12-10T11:00:00Z');
		const [, b] = [rechnung({ created: '2026-12-10', added: '2026-12-10T10:50:00Z' }), rechnung({ created: '2026-12-10', added: '2026-12-10T10:50:00Z' })];
		await alles();
		vi.setSystemTime('2026-12-17T11:00:00Z');
		postfach.length = 0;
		// Der Push-Dienst braucht einen Moment: Nach der ersten Erinnerung hakt Anna die zweite ab.
		const echt = postfach.push.bind(postfach);
		let los: Promise<unknown> | undefined;
		postfach.push = (...p) => {
			los ??= db.update(dokument).set({ erledigtAm: new Date(), erledigtVon: anna.id, erledigtAls: 'getan', erledigtGemeldet: true }).where(eq(dokument.id, b.id)).then(() => {});
			return echt(...p);
		};
		await erinnern();
		await los;
		postfach.push = Array.prototype.push;
		expect(postfach.filter((p) => p.marke === `dokument-${b.id}`)).toEqual([]);
	});
	test('ein Scan mit naher Frist meldet sich einmal, nicht erst mit der Erinnerung', async () => {
		am('2026-12-10T11:00:00Z');
		rechnung({ quelle: 'folder_consume', created: '2026-12-10', added: '2026-12-10T10:59:00Z' }, { frist_tage: 1 });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await erinnern();
		await alles(nach(STAPEL_RUHE_MS));
		expect(postfach.map((p) => p.text)).toHaveLength(1);
	});
});

describe('Das Eingangs-Tag', () => {
	const bulk = (weg: string) => weg.includes('bulk_edit');
	test('ein Haken bleibt erhalten, wenn der Posteingang erst nach dem Start eingerichtet wurde', async () => {
		lesemodus_setzen(true);
		w.ohne_eingang = true;
		await stammdaten(true);
		w.ohne_eingang = false;
		const d = w.ablegen({ title: 'Erster Brief', content: 'Einladung' });
		await dok.aufnehmen();
		await dok.gesehen_setzen([d.id], true, anna);

		await stammdaten(true);
		await dok.nachziehen(true);
		expect(await haken(d.id)).toEqual([anna.id]);
		expect(d.tags).toEqual([2]);
	});

	test.each(['gesehen', 'erledigt'])('nach dem Lesemodus bleibt ein lokaler Haken in Kvit (%s)', async (art) => {
		lesemodus_setzen(true);
		const d = rechnung();
		await alles();
		if (art === 'gesehen') await dok.gesehen_setzen([d.id], true, anna);
		else await dok.erledigen(d.id, 'getan', anna);
		expect(d.tags).toEqual([2]);

		dok.eingang_vergessen();
		lesemodus_setzen(false);
		await dok.nachziehen(true);
		expect(await haken(d.id)).toEqual([anna.id]);
		expect(d.tags).toEqual([2]);

		await dok.gesehen_setzen([d.id], false, anna);
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([]);
	});

	test('der letzte Haken im Lesemodus löst nach einem Neustart keine Änderung für den Haushalt aus', async () => {
		const ben = await person('ben');
		const d = rechnung();
		await alles();
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([2]);
		lesemodus_setzen(true);
		await dok.gesehen_setzen([d.id], true, ben);
		dok.eingang_vergessen();
		lesemodus_setzen(false);
		await dok.nachziehen();
		expect(d.tags).toEqual([2]);
	});

	test('Bestätigung verloren, dann den Haken zurückgenommen: Das Tag kommt wieder', async () => {
		const d = rechnung();
		await alles();
		w.stoerung = (weg) => (bulk(weg) ? ((d.tags = []), 504) : undefined);
		await dok.gesehen_setzen([d.id], true, anna);
		w.stoerung = undefined;
		await dok.gesehen_setzen([d.id], false, anna);
		for (let i = 0; i < 3; i++) {
			await new Promise((r) => setTimeout(r, 5));
			await dok.nachziehen();
		}
		expect(await haken(d.id)).toEqual([]);
		expect(d.tags).toEqual([2]);
	});
});

describe('Zusatzfelder in Paperless', () => {
	test('rückt eine Kopie nach, stehen Frist oder „Erledigt am“ auch an ihr', async () => {
		const a = await paar();
		loeschen(a.erste);
		await alles();
		expect(felder(a.zweite)).toMatchObject({ Betrag: 'EUR53.13', 'Fällig am': tag(9) });
		const b = await paar();
		await dok.erledigen(b.erste.id, 'getan', anna);
		loeschen(b.erste);
		await alles();
		expect(felder(b.zweite)).toMatchObject({ 'Erledigt am': tag(0) });
	});
	test('ist es doch eine Abbuchung, steht in Paperless keine Frist mehr', async () => {
		const d = rechnung();
		await alles();
		expect(felder(d)).toHaveProperty('Fällig am');
		d.fund = { ...d.fund!, zahlweise: 'abbuchung' };
		d.content += ' Das ziehen wir von Ihrem Konto ein.';
		await dok.neu_lesen(d.id);
		expect((await von(d.id)).faellig).toBeNull();
		expect(felder(d)).not.toHaveProperty('Fällig am');
	});
});

describe('Belegdatum aus dem falschen Satz', () => {
	test('Paperless hält ein altes Datum im Text für das Belegdatum, die Frist kommt aber noch', () => {
		const text = `Wartungsvertrag vom 01.03.2024 Rechnung RE-118 Endbetrag 53,13 EUR bitte überweisen bis 15.01.2027 IBAN ${IBANS.feger}`;
		const g = pruefen({ kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', faellig: '2027-01-15', iban: IBANS.feger, zweck: 'RE-118', wortlaut: { zahlung: 'bitte überweisen' } }, text, { tag: '2024-03-01', heute: '2026-12-20', gelesenMit: 'ki' });
		expect(g).toMatchObject({ aufgabe: 'ueberweisen', faellig: '2027-01-15' });
	});
});

describe('Mitteilung zur Mahnung', () => {
	/** Was auf dem Handy steht: zu jeder Marke die letzte Mitteilung, ohne die, die nicht mehr gelten. */
	const handy = (name: string) => {
		const da = new Map<string, string>();
		for (const p of an(name)) {
			for (const m of da.keys()) if (m !== p.marke && !p.gilt.includes(Number(m.split('-')[1]))) da.delete(m);
			da.set(p.marke, p.text);
		}
		return [...da.values()];
	};
	test('sie bleibt bei Ben stehen, solange die Rechnung offen ist', async () => {
		await person('ben', 'offen');
		rechnung({ created: tag(-20) }, {}, 'RE-1410');
		await alles();
		mahnung('RE-1410');
		await alles();
		rechnung();
		await alles();
		expect(handy('ben')).toContainEqual(expect.stringContaining('Ist noch offen'));
	});
	test('ist überwiesen, fordert auf dem anderen Handy nichts mehr zum Überweisen auf', async () => {
		const ben = await person('ben', 'offen');
		const erste = rechnung({ created: tag(-20) }, {}, 'RE-1411');
		await alles();
		mahnung('RE-1411');
		await alles();
		await dok.erledigen(erste.id, 'getan', ben);
		await erledigte_melden(nach(BEDENKZEIT_MS));
		expect(handy('anna')).toEqual(['Ben hat überwiesen.']);
	});
});

describe('Monatsrechnung in der Woche der Mahnung, dieselbe Kundennummer', () => {
	const monat = (t: number, mehr: Record<string, unknown> = {}, kurz = 'Unterricht') =>
		rechnung({ created: tag(t), title: `${kurz} ${++nr}`, content: `Musikschule\n${kurz}\nBetrag 53,13 EUR\nBitte überweisen, Zweck Kd-Nr 20817\nIBAN ${IBANS.feger}`, ...mehr }, { kurz }, 'Kd-Nr 20817');
	test('die nächste Monatsrechnung ist keine Kopie der Mahnung zur vorigen, die schon bezahlt ist', async () => {
		const november = monat(-32);
		await alles();
		await dok.erledigen(november.id, 'getan', anna);
		const erinnert = monat(-3, {}, 'Zahlungserinnerung');
		await alles();
		expect(await offen()).toEqual([erinnert.id]);
		const dezember = monat(0);
		await alles();
		expect(await offen()).toEqual([erinnert.id, dezember.id]);
	});
	test('auch dann nicht, wenn die gemahnte Rechnung hier nie ankam', async () => {
		const erinnert = monat(-3, {}, 'Zahlungserinnerung');
		await alles();
		const dezember = monat(0);
		await alles();
		expect(await offen()).toEqual([erinnert.id, dezember.id]);
	});
});

describe('Zusatzfeld zum ersten Mal gebraucht', () => {
	test('legt es im selben Moment jemand anderes an, geht „Erledigt am“ nicht verloren', async () => {
		const d = rechnung();
		await alles();
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (u, o) => {
			if (o?.method !== 'POST' || !String(u).includes('custom_fields')) return echt(u, o);
			// Paperless nimmt keinen Namen zweimal.
			const { name } = JSON.parse(String(o.body)) as { name: string };
			if (!w.felder.some((f) => f.name === name)) w.felder.push({ id: 90, name, data_type: 'date' });
			return new Response('{}', { status: 400 });
		});
		await dok.erledigen(d.id, 'getan', anna);
		await dok.felder_nachholen();
		expect(felder(d)).toHaveProperty('Erledigt am');
	});
});

describe('Von Hand unter „Offen“, was Kvit für zu alt oder bezahlt hielt', () => {
	test('„Noch einmal lesen“ nimmt es nicht wieder weg', async () => {
		const d = rechnung({ created: tag(-50) });
		await alles();
		expect(await offen()).toEqual([]);
		await dok.wieder_oeffnen(d.id, anna);
		await dok.neu_lesen(d.id);
		expect(await offen()).toEqual([d.id]);
	});
	test('auch nicht, was die KI wieder für bezahlt hält', async () => {
		const d = rechnung({}, { zahlweise: 'bezahlt' });
		await alles();
		await dok.wieder_oeffnen(d.id, anna);
		await dok.neu_lesen(d.id);
		expect(await offen()).toEqual([d.id]);
	});
});

describe('Absender und Datum berichtigt, während Kvit liest', () => {
	test('beides bleibt, wie es jemand eben eingetragen hat', async () => {
		const d = rechnung();
		await dok.aufnehmen();
		w.unterwegs = async (weg) => {
			if (!weg.includes('/v1/messages')) return;
			w.unterwegs = undefined;
			await dok.berichtigen(d.id, { absender: 'Schornsteinfeger Ahrens', datum: tag(-2) }, anna);
		};
		await dok.wartende_lesen();
		expect(await von(d.id)).toMatchObject({ absender: 'Schornsteinfeger Ahrens', datum: tag(-2) });
	});
});

describe('Erinnern, wenn eine Kopie nachrückt', () => {
	test('dieselbe Stufe kommt nicht noch einmal', async () => {
		am('2026-12-10T11:00:00Z');
		const heute = { created: '2026-12-10', added: '2026-12-10T10:50:00Z' };
		const { erste, zweite } = await paar(heute, heute);
		vi.setSystemTime('2026-12-16T11:00:00Z');
		await erinnern();
		loeschen(erste);
		await alles();
		expect(await offen()).toEqual([zweite.id]);
		vi.setSystemTime('2026-12-17T11:00:00Z');
		await erinnern();
		expect(postfach.map((p) => p.text).filter((t) => t.includes('Tage Zeit'))).toEqual(['Noch 3 Tage Zeit: überweisen.']);
	});
});

describe('Der Besitzer wechselt, während das Lesen scheitert', () => {
	test('auch dann steht die Kopie, die alle sehen, für sich', async () => {
		const ben = await person('ben', 'offen');
		const { erste, zweite } = await paar();
		erste.owner = 3;
		w.stoerung = (weg) => (weg.includes('/v1/messages') ? 400 : undefined);
		await dok.neu_lesen(erste.id);
		w.stoerung = undefined;
		await alles();
		expect(await offen(ben)).toEqual([zweite.id]);
	});
});

describe('Gemahnt, und zwei Monate sind schon bezahlt', () => {
	test('der Satz nennt den letzten, nicht den ersten', async () => {
		const monat = (t: number, kurz = 'Unterricht') =>
			rechnung({ created: tag(t), title: `${kurz} ${++nr}`, content: `Musikschule\n${kurz}\nBetrag 53,13 EUR\nBitte überweisen, Zweck Kd-Nr 20817\nIBAN ${IBANS.feger}` }, { kurz }, 'Kd-Nr 20817');
		const [a, b] = [monat(-40), monat(-10)];
		await alles();
		await dok.erledigen(a.id, 'getan', anna);
		await db.update(dokument).set({ erledigtAm: nach(-30 * 24 * STUNDE) }).where(eq(dokument.id, a.id));
		await dok.erledigen(b.id, 'getan', anna);
		const m = monat(0, 'Zahlungserinnerung');
		await alles();
		expect((await von(m.id)).zweifel).toEqual([expect.stringContaining(`am ${tag_mit_monat(tag(0), tag(0))}`)]);
	});
});

describe('Mahnung zu etwas Abgehaktem, noch einmal gelesen', () => {
	test('sie sagt weiter, dass schon abgehakt ist', async () => {
		const erste = rechnung({ created: tag(-25) }, {}, 'RE-2300');
		await alles();
		await dok.erledigen(erste.id, 'getan', anna);
		const m = mahnung('RE-2300');
		await alles();
		const vorher = (await von(m.id)).zweifel;
		expect(vorher).toEqual([expect.stringContaining('schon abgehakt')]);
		await dok.neu_lesen(m.id);
		expect((await von(m.id)).zweifel).toEqual(vorher);
	});
});

describe('Zu welchem Monat eine Mahnung gehört', () => {
	const monat = (t: number, kurz = 'Unterricht') =>
		rechnung({ created: tag(t), title: `${kurz} ${++nr}`, content: `Musikschule\n${kurz}\nBetrag 53,13 EUR\nBitte überweisen, Zweck Kd-Nr 20817\nIBAN ${IBANS.feger}` }, { kurz }, 'Kd-Nr 20817');
	test('eine Mahnung, die älter ist als die einzige Rechnung hier, gehört nicht zu ihr', async () => {
		const dezember = monat(-2);
		await alles();
		const m = monat(-20, 'Zahlungserinnerung');
		await alles();
		expect((await offen()).sort()).toEqual([dezember.id, m.id].sort());
	});
	test('Oktober bezahlt, November offen und überfällig: Die Mahnung gehört zum November', async () => {
		const oktober = monat(-44);
		await alles();
		await dok.erledigen(oktober.id, 'getan', anna);
		const november = monat(-14);
		await alles();
		const m = monat(0, 'Zahlungserinnerung');
		await alles();
		expect(await offen()).toEqual([november.id]);
		expect((await von(m.id)).doppeltVon).toBe(november.id);
	});
	test('November bezahlt, Dezember offen, aber noch nicht fällig: Da soll jemand nachsehen', async () => {
		const november = monat(-32);
		await alles();
		await dok.erledigen(november.id, 'getan', anna);
		const dezember = monat(-2);
		await alles();
		const m = monat(0, 'Zahlungserinnerung');
		await alles();
		expect((await offen()).sort()).toEqual([dezember.id, m.id].sort());
		expect((await von(m.id)).zweifel).toEqual([expect.stringContaining('schon abgehakt')]);
	});
});

describe('Das neue Lesen findet nichts Sicheres', () => {
	test('Betrag, Frist und Bankverbindung einer offenen Rechnung bleiben stehen', async () => {
		const d = rechnung();
		await alles();
		const { betrag, faellig, iban, zweck } = await von(d.id);
		d.fund = { ...LEER, kurz: 'Rechnung', zahlweise: 'unklar' };
		await dok.neu_lesen(d.id);
		expect(await von(d.id)).toMatchObject({ aufgabe: 'ueberweisen', betrag, faellig, iban, zweck });
	});
	test('auch was jemand selbst eingetragen hat', async () => {
		const d = rechnung({ content: `Bitte überweisen Sie 53,13 EUR und melden Sie sich bis zum ${tag(20).split('-').reverse().join('.')} an` }, { zahlweise: 'keine', betrag: null });
		await alles();
		await dok.wieder_oeffnen(d.id, anna);
		await dok.berichtigen(d.id, { betrag: 53.13, faellig: tag(3) }, anna);
		d.fund = { ...LEER, kurz: 'Einladung', faellig: tag(20), antwort: 'Zum Ausflug anmelden' };
		await dok.neu_lesen(d.id);
		expect(await von(d.id)).toMatchObject({ aufgabe: 'ueberweisen', betrag: 53.13, faellig: tag(3) });
	});
});

describe('„Sollten Sie bereits bezahlt haben, …“ steht in fast jeder Mahnung', () => {
	const SATZ = 'Sollten Sie den Betrag bereits bezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.';
	const uebliche = (zweck: string) => mahnung(zweck, { content: `Schornsteinfeger Lüders\nZahlungserinnerung zu ${zweck}\nOffener Betrag 53,13 EUR\nBitte überweisen Sie den Betrag.\n${SATZ}\nIBAN ${IBANS.feger}` });
	test('kam die Rechnung hier nie an, steht die Mahnung unter „Offen“', async () => {
		const m = uebliche('RE-2700');
		await alles();
		expect(await offen()).toEqual([m.id]);
	});
	test('ist die Rechnung noch offen, bekommen alle Bescheid', async () => {
		await person('ben', 'offen');
		rechnung({ created: tag(-25) }, {}, 'RE-2701');
		await alles();
		postfach.length = 0;
		uebliche('RE-2701');
		await alles();
		for (const p of ['anna', 'ben']) expect(an(p).map((x) => x.text), p).toEqual(['Zahlungserinnerung. Ist noch offen, bitte überweisen.']);
	});
	test.each([SATZ, 'Falls Sie die Rechnung bereits beglichen haben, danken wir Ihnen.', 'Haben Sie bereits bezahlt? Dann ist dieses Schreiben gegenstandslos.', 'Bei bereits beglichener Forderung bitten wir Sie, dieses Schreiben zu ignorieren.'])('%s', (satz) => {
		expect(lesen(satz).aufgabe).toBe('ueberweisen');
	});
	test.each(['Der Betrag wurde bereits bezahlt.', 'Haben Sie Fragen? Diese Rechnung ist bereits beglichen.', 'Betrag dankend erhalten.'])('weiter „bitte ansehen“: %s', (satz) => {
		expect(lesen(satz)).toMatchObject({ aufgabe: null, zahlweise: 'unklar' });
	});
});
/** Ein Text, den die KI für eine Überweisung hält. */
const lesen = (satz: string) =>
	pruefen({ kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', iban: IBANS.feger, zweck: 'RE-118', frist_tage: 7, wortlaut: { zahlung: satz } }, `Rechnung RE-118 Betrag 53,13 EUR ${satz} IBAN ${IBANS.feger}`, { tag: '2026-12-17', heute: '2026-12-20', gelesenMit: 'ki' });

describe('Lastschrift mit Datum im Satz', () => {
	test('Werbung für die Lastschrift im nächsten Satz ändert nichts', () => {
		expect(lesen('Der Betrag wird fällig am 15.01.2027. Für das Lastschriftverfahren senden Sie uns eine Einzugsermächtigung.').aufgabe).toBe('ueberweisen');
	});
	test.each(['Der Rechnungsbetrag wird am 02.01.2027 per SEPA-Lastschrift von Ihrem Konto abgebucht.', 'Wir ziehen den Betrag am 02.01.2027 per SEPA-Lastschrift ein.'])('%s', (satz) => {
		expect(lesen(satz)).toMatchObject({ aufgabe: null, zahlweise: 'unklar' });
	});
});

describe('Am Tag der Ankunft von Hand unter „Offen“ gestellt', () => {
	test('auch Ben erfährt davon, ehe die Frist vorbei ist', async () => {
		await person('ben', 'offen');
		am('2026-12-10T09:00:00Z');
		const d = rechnung({ created: '2026-12-10', added: '2026-12-10T08:50:00Z' }, { zahlweise: 'unklar' });
		await alles();
		await dok.wieder_oeffnen(d.id, anna);
		await dok.berichtigen(d.id, { faellig: '2026-12-11' }, anna);
		for (const zeit of ['2026-12-10T10:00:00Z', '2026-12-10T18:00:00Z', '2026-12-11T09:00:00Z', '2026-12-11T18:00:00Z']) {
			vi.setSystemTime(zeit);
			await erinnern();
		}
		expect(an('ben').map((p) => p.text)).not.toEqual([]);
	});
});
