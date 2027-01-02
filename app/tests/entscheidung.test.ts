/**
 * Was unter „Offen“ steht, und wer darüber entscheidet: Keine Rechnung darf
 * dort still verschwinden, und was ein Mensch entschieden hat, gilt mehr als
 * das, was Kvit danach liest.
 */
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, gesehen } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { BEDENKZEIT_MS, erinnern, erledigte_melden, neue_melden, STAPEL_RUHE_MS } from '#lib/server/melden';
import { stammdaten } from '#lib/server/paperless';
import { tag_mit_monat } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { IBANS, LEER, type Welt } from '../werkzeuge/probewelt/welt';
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
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});
afterAll(welt_aus);

const STUNDE = 3600_000;
const nach = (ms: number) => new Date(Date.now() + ms);
const vorhin = (min: number) => nach(-min * 60_000).toISOString();
const tag = (n: number) => tag_schluessel(nach(n * 24 * STUNDE));
const alles = async (jetzt = new Date()) => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen(jetzt);
	await neue_melden(jetzt);
};
/** Stellt die Uhr, für Abläufe über Wochen. */
const am = (zeit: string) => (vi.useFakeTimers({ toFake: ['Date'] }), vi.setSystemTime(zeit));
let nr = 0;
const rechnung = (mehr: Record<string, unknown> = {}, fund: Record<string, unknown> = {}, zweck: string | null = `RE-${5000 + ++nr}`) =>
	w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: `Rechnung ${zweck} ${++nr}`, added: vorhin(5),
		content: `Schornsteinfeger Lüders\nRechnung ${zweck}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck, ...fund },
		...mehr
	});
const mahnung = (zweck: string, mehr = {}) => rechnung({ title: `Zahlungserinnerung ${zweck} ${++nr}`, ...mehr }, { kurz: 'Zahlungserinnerung' }, zweck);
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const offen = async (p = anna) => (await dok.offene(p)).map((d) => d.id);
const ki_weg = (status = 529) => (w.stoerung = (weg) => (weg.includes('/v1/messages') ? status : undefined));
/** Erste und zweite Fassung derselben Rechnung. */
const paar = async (zweck = `RE-${8000 + ++nr}`) => {
	const erste = rechnung({}, {}, zweck);
	await alles();
	const zweite = rechnung({}, {}, zweck);
	await alles();
	expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
	return { erste, zweite };
};

describe('Was ein Original ist', () => {
	test('eine Rechnung, die beim Ablegen zu alt war, ist keins: Die Mahnung dazu steht unter „Offen“', async () => {
		const alt = rechnung({ created: tag(-50) }, { frist_tage: 14 }, 'RE-900');
		await alles();
		expect(await von(alt.id)).toMatchObject({ aufgabe: null, zahlweise: 'ueberweisen' });
		const m = mahnung('RE-900', { created: tag(-2) });
		await alles();
		expect(await offen()).toEqual([m.id]);
	});

	test('eine, die nicht alle sehen dürfen, auch nicht', async () => {
		w.konten.push({ id: 9, username: 'scanner' });
		await stammdaten(true);
		rechnung({ owner: 9 }, {}, 'RE-5501');
		rechnung({ owner: 4 }, {}, 'RE-5502');
		await alles();
		const [eins, zwei] = [rechnung({}, {}, 'RE-5501'), rechnung({}, {}, 'RE-5502')];
		await alles();
		expect(await offen()).toEqual([eins.id, zwei.id]);
		// Umgekehrt schon: Was allen gehört, sieht auch Anna.
		const meine = rechnung({ owner: 3 }, {}, 'RE-5501');
		await alles();
		expect(await von(meine.id)).toMatchObject({ aufgabe: null, doppeltVon: eins.id });
	});

	test('ohne Nummer müssen Absender, Tag und Bankverbindung stimmen', async () => {
		const ohne = (absender: string | undefined, iban: string) => rechnung({ absender, content: `Verein\nBeitrag\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${iban}` }, { iban, zweck: null }, null);
		const l = [ohne(undefined, IBANS.feger), ohne(undefined, IBANS.feger), ohne('Verein', IBANS.feger), ohne('Verein', IBANS.glanz)];
		const kopie = ohne('Verein', IBANS.feger);
		await alles();
		expect(await offen()).toEqual(l.map((d) => d.id));
		expect((await von(kopie.id)).doppeltVon).toBe(l[2].id);
	});
});

describe('Eine Mahnung', () => {
	test('zu etwas Offenem ist keine zweite Aufgabe, meldet sich aber bei allen', async () => {
		await person('ben', 'offen');
		const erste = rechnung({ created: tag(-40) }, {}, 'RE-780');
		await alles();
		postfach.length = 0;
		const m = mahnung('RE-780');
		await alles();
		expect(await offen()).toEqual([erste.id]);
		expect(await von(m.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
		for (const p of ['anna', 'ben']) expect(an(p).map((x) => x.text), p).toEqual(['Zahlungserinnerung. Ist noch offen, bitte überweisen.']);
	});

	test('zu etwas Abgehaktem ist eine Aufgabe und sagt, wer es wann abgehakt hat', async () => {
		const erste = rechnung({ created: tag(-25) }, {}, 'RE-5601');
		await alles();
		await dok.erledigen(erste.id, 'getan', anna);
		postfach.length = 0;
		const m = mahnung('RE-5601');
		await alles();
		const satz = `Dieselbe Rechnung ist schon abgehakt, am ${tag_mit_monat(tag(0), tag(0))} von Anna.`;
		expect(await offen()).toEqual([m.id]);
		expect((await von(m.id)).zweifel).toContain(satz);
		expect(postfach.map((p) => p.text)).toEqual([`Zahlungserinnerung. ${satz}`]);
	});

	test('eine gewöhnliche zweite Fassung von etwas Abgehaktem bleibt still', async () => {
		const erste = rechnung({}, {}, 'RE-5701');
		await alles();
		await dok.erledigen(erste.id, 'getan', anna);
		postfach.length = 0;
		rechnung({}, {}, 'RE-5701');
		await alles();
		expect(await offen()).toEqual([]);
		expect(postfach.map((p) => p.text)).toEqual(['Rechnung. Liegt schon vor.']);
	});
});

describe('Noch einmal lesen', () => {
	test('scheitert es, bleibt alles, wie es war', async () => {
		const { erste, zweite } = await paar();
		const vorher = [await von(erste.id), await von(zweite.id)];
		for (const status of [400, 529]) {
			ki_weg(status);
			for (const d of [zweite, erste]) expect(await dok.neu_lesen(d.id)).toBe(false);
		}
		w.stoerung = undefined;
		expect(await offen()).toEqual([erste.id]);
		for (const v of vorher) expect({ ...(await von(v.id)), versuche: 0 }).toEqual({ ...v, versuche: 0 });
		expect(await dok.neu_lesen(erste.id)).toBe(true);
		// Paperless ganz weg: Der nächste Lauf holt es nach.
		w.gestoert = true;
		expect(await dok.neu_lesen(erste.id)).toBe(false);
		w.gestoert = false;
		expect(await von(erste.id)).toMatchObject({ stand: 'wartet', aufgabe: 'ueberweisen' });
		await dok.wartende_lesen();
		expect(await von(erste.id)).toMatchObject({ stand: 'gelesen', aufgabe: 'ueberweisen' });
	});

	test('beide Fassungen zugleich: Eine bleibt offen, nicht keine und nicht zwei', async () => {
		const { erste, zweite } = await paar();
		w.unterwegs = async (weg) => void (weg.includes('/v1/messages') && (await new Promise((r) => setTimeout(r, 30))));
		await Promise.all([dok.neu_lesen(erste.id), dok.neu_lesen(zweite.id)]);
		expect(await offen()).toEqual([erste.id]);
	});

	test('zweimal zugleich dasselbe fragt die KI nur einmal', async () => {
		const d = rechnung();
		await alles();
		w.unterwegs = async (weg) => void (weg.includes('/v1/messages') && (await new Promise((r) => setTimeout(r, 30))));
		const vorher = w.ki_anfragen;
		await Promise.all([dok.neu_lesen(d.id), dok.neu_lesen(d.id), dok.neu_lesen(d.id)]);
		expect(w.ki_anfragen - vorher).toBe(1);
		expect(await von(d.id)).toMatchObject({ stand: 'gelesen', aufgabe: 'ueberweisen' });
	});

	test('zwei, die jemand bewusst beide offen haben will, bleiben beide offen', async () => {
		const { erste, zweite } = await paar();
		await dok.wieder_oeffnen(zweite.id, anna);
		await Promise.all([dok.neu_lesen(erste.id), dok.neu_lesen(zweite.id)]);
		expect(await offen()).toEqual([erste.id, zweite.id]);
	});

	test('ist die erste doch eine Abbuchung oder lautet anders, steht die zweite wieder für sich', async () => {
		const { erste, zweite } = await paar();
		erste.fund = { ...erste.fund!, zahlweise: 'abbuchung' };
		erste.content += ' Das ziehen wir von Ihrem Konto ein.';
		await dok.neu_lesen(erste.id);
		expect(await offen()).toEqual([zweite.id]);
		expect((await von(zweite.id)).doppeltVon).toBeNull();

		const b = await paar();
		b.erste.fund = { ...b.erste.fund!, betrag: 44 };
		b.erste.content = b.erste.content.replace('53,13', '44,00');
		await dok.neu_lesen(b.erste.id);
		expect(await offen()).toEqual([zweite.id, b.erste.id, b.zweite.id]);
	});

	test('rechnet mit dem Tag, an dem der Beleg kam, nicht mit heute', async () => {
		am('2026-11-05T10:00:00Z');
		const lang = rechnung({ created: '2026-11-03', added: '2026-11-05T09:50:00Z' }, { frist_tage: 60 });
		const sofort = rechnung({ created: '2026-11-03', added: '2026-11-05T09:50:00Z' }, { frist_tage: 0 });
		const antwort = rechnung(
			{ created: '2026-11-03', added: '2026-11-05T09:50:00Z', content: 'Bitte senden Sie uns die Unterlagen bis zum 12.11.2026 zurück, vielen Dank' },
			{ zahlweise: 'keine', betrag: null, iban: null, frist_tage: null, faellig: '2026-11-12', antwort: 'Unterlagen zurücksenden' }
		);
		await alles();
		const vorher = await Promise.all([lang, sofort, antwort].map((d) => von(d.id)));
		expect(vorher.map((d) => [d.aufgabe, d.faellig])).toEqual([['ueberweisen', '2027-01-02'], ['ueberweisen', '2026-11-05'], ['antworten', '2026-11-12']]);
		vi.setSystemTime('2026-12-23T10:00:00Z');
		for (const d of [lang, sofort, antwort]) await dok.neu_lesen(d.id);
		const nachher = await Promise.all([lang, sofort, antwort].map((d) => von(d.id)));
		expect(nachher.map((d) => [d.aufgabe, d.faellig])).toEqual(vorher.map((d) => [d.aufgabe, d.faellig]));
	});

	test('dieselbe Frist erinnert nicht noch einmal von vorn, eine andere schon', async () => {
		const d = rechnung();
		await alles();
		await db.update(dokument).set({ erinnert: 2 }).where(eq(dokument.id, d.id));
		await dok.neu_lesen(d.id);
		expect((await von(d.id)).erinnert).toBe(2);
		d.fund = { ...d.fund!, frist_tage: 12 };
		await dok.neu_lesen(d.id);
		expect((await von(d.id)).erinnert).toBe(0);
	});

	test.each(['getan', 'unnoetig'] as const)('was als „%s“ abgehakt ist, bleibt abgehakt, hier und in Paperless', async (als) => {
		const ben = await person('ben', 'offen');
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, als, anna);
		const dort = structuredClone(d.custom_fields);
		const vorher = await von(d.id);
		for (const zahlweise of ['ueberweisen', 'abbuchung']) {
			d.fund = { ...d.fund!, zahlweise };
			await dok.neu_lesen(d.id);
			expect([await offen(anna), await offen(ben)]).toEqual([[], []]);
			const { erledigtAm, erledigtVon, erledigtAls, aufgabe } = vorher;
			expect(await von(d.id)).toMatchObject({ erledigtAm, erledigtVon, erledigtAls, aufgabe });
			expect(d.custom_fields).toEqual(expect.arrayContaining(dort));
			expect(d.custom_fields).toHaveLength(dort.length);
		}
	});
});

describe('Von Hand entschieden, während Kvit noch liest', () => {
	test('„Muss ich noch überweisen“ bleibt stehen', async () => {
		const d = rechnung({}, { zahlweise: 'unklar' });
		await dok.aufnehmen();
		await dok.wieder_oeffnen(d.id, anna);
		await dok.wartende_lesen();
		expect(await offen()).toEqual([d.id]);
		expect(await von(d.id)).toMatchObject({ stand: 'gelesen', aufgabe: 'ueberweisen', zahlweise: 'ueberweisen' });
	});

	test('ein berichtigter Betrag und eine berichtigte Frist auch, vor und während dem Lesen', async () => {
		const [vorher, dabei] = [rechnung(), rechnung()];
		await dok.aufnehmen();
		const soll = { betrag: 40, faellig: tag(3) };
		await dok.berichtigen(vorher.id, soll, anna);
		await dok.wartende_lesen();
		expect(await von(vorher.id)).toMatchObject({ ...soll, stand: 'gelesen' });
		// Beim zweiten Lesen gilt das Gelesene, außer es ändert jemand etwas, während es läuft.
		let erstes = true;
		w.unterwegs = async (weg) => {
			if (!weg.includes('/v1/messages') || !erstes) return;
			erstes = false;
			await dok.berichtigen(dabei.id, soll, anna);
		};
		await dok.neu_lesen(dabei.id);
		expect(await von(dabei.id)).toMatchObject(soll);
		const betrag = dabei.custom_fields.find((f) => f.field === w.felder.find((x) => x.name === 'Betrag')!.id);
		expect(betrag?.value).toBe('EUR40.00');
	});
});

describe('Die Claude-API ist gestört', () => {
	test('nach zehn Versuchen kommt die Mitteilung ohne Einzelheiten, und eine Stunde später liest Kvit doch noch', async () => {
		await person('ben', 'offen');
		const d = rechnung();
		ki_weg();
		for (let i = 0; i < 9; i++) await db.update(dokument).set({ versuche: i + 1 });
		await dok.aufnehmen();
		await db.update(dokument).set({ versuche: 9 }).where(eq(dokument.id, d.id));
		await alles();
		expect(await von(d.id)).toMatchObject({ stand: 'ungelesen', aufgabe: null });
		// Es könnte eine Frist darinstehen. Deshalb erfährt es auch, wer nur Offenes bekommt.
		expect([an('anna'), an('ben')].map((l) => l.map((p) => p.text))).toEqual([[expect.stringMatching(/ansehen/)], [expect.stringMatching(/ansehen/)]]);
		w.stoerung = undefined;
		await alles(nach(0.9 * STUNDE));
		expect((await von(d.id)).stand).toBe('ungelesen');
		await alles(nach(1.1 * STUNDE));
		expect(await offen()).toEqual([d.id]);
		// Die zweite Mitteilung ersetzt bei beiden die erste.
		expect(an('ben').at(-1)!.text).toMatch(/überweisen/);
		for (const wer of ['anna', 'ben']) expect(new Set(an(wer).map((p) => p.marke)).size).toBe(1);
		const n = postfach.length;
		await alles(nach(5 * STUNDE));
		expect(postfach).toHaveLength(n);
	});

	test('ist das Guthaben leer, wird es immer seltener versucht, nach zwei Wochen einmal in der Woche und nach 90 Tagen gar nicht mehr', async () => {
		const d = rechnung();
		ki_weg(400);
		await alles();
		expect(await von(d.id)).toMatchObject({ stand: 'ungelesen', versuche: 1 });
		const stand = async (stunden: number) => (await dok.wartende_lesen(nach(stunden * STUNDE)), (await von(d.id)).versuche);
		expect([await stand(1.1), await stand(2), await stand(3.2), await stand(7), await stand(7.3)]).toEqual([2, 2, 3, 3, 4]);
		expect([await stand(24 * 15), await stand(24 * 16), await stand(24 * 21.9), await stand(24 * 22.1)]).toEqual([5, 5, 5, 6]);
		expect(await stand(24 * 91)).toBe(6);
	});

	test('geht die KI erst nach drei Wochen wieder, steht die Rechnung danach doch noch unter „Offen“', async () => {
		const d = rechnung();
		ki_weg(400);
		await alles();
		await alles(nach(24 * 20 * STUNDE));
		expect([await offen(), (await von(d.id)).stand]).toEqual([[], 'ungelesen']);
		w.stoerung = undefined;
		await alles(nach(24 * 28 * STUNDE));
		expect([await offen(), (await von(d.id)).stand]).toEqual([[d.id], 'gelesen']);
	});

	test('liest die KI wieder, ist gleich alles dran, was ihretwegen liegen blieb', async () => {
		const [alt, auch] = [rechnung(), rechnung()];
		ki_weg(400);
		await alles();
		await alles(nach(24 * 20 * STUNDE));
		expect([(await von(alt.id)).stand, (await von(auch.id)).stand]).toEqual(['ungelesen', 'ungelesen']);
		w.stoerung = undefined;
		// Ohne den neuen Beleg wären beide erst in einer Woche wieder dran.
		const neu = rechnung();
		await alles(nach(24 * 20 * STUNDE + STUNDE));
		expect((await von(neu.id)).stand).toBe('gelesen');
		await alles(nach(24 * 20 * STUNDE + 1.1 * STUNDE));
		expect([(await von(alt.id)).stand, (await von(auch.id)).stand]).toEqual(['gelesen', 'gelesen']);
	});

	test('was sich nie lesen lässt, versucht Kvit nicht nach jedem neuen Beleg wieder', async () => {
		const unlesbar = () => rechnung({ content: 'unlesbar '.repeat(20) });
		const [a, b] = [unlesbar(), unlesbar()];
		w.ki_stoerung = ({ text }) => (text.includes('unlesbar') ? 400 : undefined);
		await alles();
		const versuche = async () => [(await von(a.id)).versuche, (await von(b.id)).versuche];
		expect(await versuche()).toEqual([1, 1]);
		// Beim ersten neuen könnte es an der KI gelegen haben. Danach steht fest, dass es am Dokument liegt.
		for (const min of [5, 10, 15, 20, 25]) {
			const neu = rechnung();
			await alles(nach(min * 60_000));
			expect((await von(neu.id)).stand).toBe('gelesen');
		}
		expect(await versuche()).toEqual([2, 2]);
	});

	test('was jemand abgehakt hat, liest Kvit nach zwei Wochen nicht mehr: Von Hand überwiesen, stünde es sonst wieder unter „Offen“', async () => {
		const [abgehakt, uebersehen] = [rechnung(), rechnung()];
		ki_weg(400);
		await alles();
		await dok.gesehen_setzen([abgehakt.id], true, anna);
		w.stoerung = undefined;
		const vorher = postfach.length;
		await alles(nach(24 * 21 * STUNDE));
		expect([(await von(abgehakt.id)).stand, (await von(uebersehen.id)).stand]).toEqual(['ungelesen', 'gelesen']);
		expect(await offen()).toEqual([uebersehen.id]);
		expect(postfach.length - vorher).toBe(1);
	});

	test('was schon vor Kvit im Eingang lag, zählt ab dem Tag, an dem Kvit es aufnahm', async () => {
		await leeren();
		w = await welt_an();
		anna = await person('anna');
		const d = rechnung({ added: tag(-400) + 'T09:00:00Z', created: tag(-400) });
		ki_weg(400);
		await alles();
		expect((await von(d.id)).stand).toBe('ungelesen');
		w.stoerung = undefined;
		await alles(nach(24 * 7.1 * STUNDE));
		expect((await von(d.id)).stand).toBe('gelesen');
		expect(postfach).toEqual([]);
	});

	test('was beim ersten Start schon im Eingang lag, meldet sich auch dann nicht', async () => {
		await leeren();
		w = await welt_an();
		anna = await person('anna');
		const d = rechnung();
		ki_weg(400);
		await alles();
		w.stoerung = undefined;
		await alles(nach(2 * STUNDE));
		expect(await offen()).toEqual([d.id]);
		expect(postfach).toEqual([]);
	});

	test('was klemmt, hält frisch Dazugekommenes nicht auf', async () => {
		const alt = rechnung();
		await dok.aufnehmen();
		await db.update(dokument).set({ versuche: 3 }).where(eq(dokument.id, alt.id));
		const neu = rechnung();
		const reihe: string[] = [];
		w.unterwegs = (weg) => {
			const m = weg.match(/documents\/(\d+)\/\?/);
			if (m) reihe.push(m[1]);
		};
		await dok.aufnehmen();
		await dok.wartende_lesen();
		expect(reihe).toEqual([String(neu.id), String(alt.id)]);
	});
});

describe('Mitteilungen', () => {
	test('gescannt und gleich überwiesen: Danach sagt niemand mehr „Bitte überweisen“', async () => {
		await person('ben', 'offen');
		const d = rechnung({ quelle: 'folder_consume', added: vorhin(1) });
		await alles();
		expect(postfach).toEqual([]);
		await dok.erledigen(d.id, 'getan', anna);
		// Noch in der Bedenkzeit: Weder das eine noch das andere geht hinaus.
		await neue_melden(nach(STAPEL_RUHE_MS));
		expect(postfach).toEqual([]);
		await erledigte_melden(nach(BEDENKZEIT_MS));
		await neue_melden(nach(STAPEL_RUHE_MS));
		expect(postfach.map((p) => [p.an, p.text])).toEqual([['ben', 'Anna hat überwiesen.']]);
		expect((await von(d.id)).gemeldetAm).not.toBeNull();
	});

	test('in der Bedenkzeit zurückgenommen, kommt die gewöhnliche Mitteilung', async () => {
		await person('ben', 'offen');
		const d = rechnung({ quelle: 'folder_consume', added: vorhin(1) });
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		await neue_melden(nach(STAPEL_RUHE_MS));
		await dok.wieder_oeffnen(d.id, anna);
		await neue_melden(nach(STAPEL_RUHE_MS));
		expect(an('ben').map((p) => p.text)).toEqual([expect.stringContaining('überweisen')]);
	});

	test('Paperless weg, während ein Scan wartet: Post aus der Mail wird trotzdem gemeldet', async () => {
		const mail = rechnung();
		w.ablegen({ title: 'Scan', art: 'Brief', content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', quelle: 'folder_consume', added: vorhin(5) });
		await dok.aufnehmen();
		await dok.wartende_lesen();
		w.gestoert = true;
		await neue_melden();
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${mail.id}`]);
	});

	test('eine Antwort, deren Frist jemand entfernt hat, meldet sich einmal nach zehn Tagen', async () => {
		const d = w.ablegen({ absender: 'Gemeinde', art: 'Brief', title: 'Ausflug', added: vorhin(5), content: `Einladung, bitte bis ${tag(20).split('-').reverse().join('.')} anmelden, vielen Dank und viele Grüße`, fund: { ...LEER, kurz: 'Ausflug', faellig: tag(20), antwort: 'Zum Ausflug anmelden' } });
		await alles();
		await dok.berichtigen(d.id, { faellig: null }, anna);
		postfach.length = 0;
		for (const t of [9, 11, 12, 30, 60]) {
			const mittag = nach(t * 24 * STUNDE);
			mittag.setHours(12, 0, 0, 0);
			await erinnern(mittag);
		}
		expect(postfach.map((p) => p.text)).toEqual(['Seit 10 Tagen offen: zum Ausflug anmelden.']);
	});
});

describe('Später für sich allein genommen oder verschwunden', () => {
	const alt = async (d: { id: number; added: string }) => {
		d.added = nach(-20 * 24 * STUNDE).toISOString();
		await db.update(dokument).set({ hinzugefuegtAm: new Date(d.added) }).where(eq(dokument.id, d.id));
	};

	test('einen alten, erledigten Beleg sieht die andere Person nach dem großen Abgleich nicht mehr', async () => {
		const ben = await person('ben', 'alles');
		const d = rechnung();
		await alles();
		await dok.erledigen(d.id, 'getan', anna);
		await dok.gesehen_setzen([d.id], true, ben);
		await alt(d);
		d.owner = 3;
		await dok.nachziehen(true);
		expect(await dok.eines(d.id, ben)).toBeNull();
		expect((await dok.erledigte(ben)).zeilen).toEqual([]);
		expect(await dok.eines(d.id, anna)).toMatchObject({ besitzer: 'anna', erledigtAls: 'getan' });
	});

	test('fehlt ein Dokument nur in der Liste, vergisst Kvit es nicht', async () => {
		const [da, weg] = [rechnung(), rechnung()];
		await alles();
		await dok.gesehen_setzen([da.id, weg.id], true, anna);
		w.dokumente = w.dokumente.filter((d) => d.id !== weg.id);
		// Paperless antwortet auf die Sammelfrage mit nichts, auf die einzelne richtig.
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation((u, o) => (String(u).includes('id__in=') ? Promise.resolve(Response.json({ count: 0, next: null, results: [] })) : echt(u, o)));
		await dok.nachziehen();
		expect(await offen()).toEqual([da.id]);
		expect(await db.select().from(gesehen).where(eq(gesehen.dokumentId, da.id))).toHaveLength(1);
	});

	test('gibt es in Paperless kein Eingangs-Tag mehr, gilt deshalb nicht alles als gesehen', async () => {
		const d = rechnung();
		await alles();
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation((u, o) => (/api\/tags\/|is_in_inbox/.test(String(u)) ? Promise.resolve(Response.json({ count: 0, next: null, results: [] })) : echt(u, o)));
		await stammdaten(true);
		await dok.nachziehen();
		expect((await dok.neue(anna)).map((x) => x.d.id)).toEqual([d.id]);
	});
});
