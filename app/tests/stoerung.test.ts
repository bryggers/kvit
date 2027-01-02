/**
 * Was schiefgehen kann, während Kvit arbeitet: Paperless antwortet nicht
 * oder zu spät, zwei Personen tippen zugleich, ein Dokument ist kaputt.
 * Danach muss trotzdem alles stimmen.
 */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, dokument, gesehen } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { tag_schluessel } from '#lib/zeit';
import { neue_melden, STAPEL_RUHE_MS } from '#lib/server/melden';
import { mehrere, stammdaten } from '#lib/server/paperless';
import { seite_als_bild } from '#lib/server/seiten';
import { lauf } from '#lib/server/takt';
import { umfang_setzen } from '#lib/server/umfang';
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
});
afterAll(welt_aus);

const vorhin = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const tag = (n: number) => tag_schluessel(new Date(Date.now() + n * 86_400_000));
const alles = async (jetzt = new Date()) => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen(jetzt);
	await neue_melden(jetzt);
};
let nr = 0;
/** Jede mit eigener Nummer, sonst hielte Kvit sie für dieselbe. */
const rechnung = (mehr = {}, zweck = `RE-${1000 + ++nr}`) =>
	w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: `Rechnung ${zweck}`, added: vorhin(5),
		content: `Schornsteinfeger Lüders\nRechnung ${zweck}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck },
		...mehr
	});
const brief = (mehr = {}) => w.ablegen({ title: `Brief ${++nr}`, art: 'Brief', added: vorhin(5), content: 'Ein Brief mit genug Text, damit er nicht als leeres Blatt gilt.', ...mehr });
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const haken = async (id: number) => (await db.select().from(gesehen).where(eq(gesehen.dokumentId, id))).map((x) => x.benutzerId);
const im_eingang = (weg: string) => weg.includes('is_in_inbox');

/** Im Test liegen Tipp und Abgleich sonst in derselben Millisekunde. */
const spaeter = () => new Promise((r) => setTimeout(r, 5));
describe('Wettlauf mit dem Abgleich', () => {
	test('wer abhakt, während Paperless noch den alten Stand schickt, behält den Haken', async () => {
		const d = brief();
		await alles();
		let einmal = true;
		w.unterwegs = async (weg) => {
			if (!im_eingang(weg) || !einmal) return;
			einmal = false;
			await dok.gesehen_setzen([d.id], true, anna);
		};
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([anna.id]);
		expect(await von(d.id)).toMatchObject({ eingang: false });
		await dok.nachziehen();
		expect((await dok.zahlen(anna)).neu).toBe(0);
	});

	test('nimmt eine Person den Eingang weg, gilt das nicht als „in Paperless weggenommen“', async () => {
		const ben = await person('ben', 'offen');
		const d = rechnung();
		await alles();
		// Das Tag ist in Paperless schon weg, Kvit hat es sich aber noch nicht gemerkt.
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		w.unterwegs = (weg) => (weg.includes('bulk_edit') ? weiter : undefined);
		const tippen = dok.gesehen_setzen([d.id], true, anna);
		while (d.tags.length) await new Promise((r) => setTimeout(r, 5));
		await dok.nachziehen();
		los();
		await tippen;
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([anna.id]);
		expect((await dok.zahlen(ben)).neu).toBe(1);
	});

	test('in Paperless wieder in den Eingang gelegt, ist es wieder neu', async () => {
		const d = brief();
		await alles();
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([]);
		await spaeter();
		await dok.nachziehen();
		d.tags = [2];
		await dok.nachziehen();
		expect((await dok.zahlen(anna)).neu).toBe(1);
	});

	test('hakt jemand ab und nimmt es gleich zurück, während Paperless beschäftigt ist, bleibt der Haken der anderen Person', async () => {
		const ben = await person('ben');
		const d = brief();
		await alles();
		await dok.gesehen_setzen([d.id], true, ben);
		w.schlange = [];
		await dok.gesehen_setzen([d.id], true, anna);
		await dok.gesehen_setzen([d.id], false, anna);
		expect(w.schlange).toHaveLength(2);
		// Der Lauf kommt davor, dazwischen und danach.
		for (const tun of [undefined, ...w.schlange.splice(0), undefined]) {
			tun?.();
			await spaeter();
			await dok.nachziehen();
			expect(await haken(d.id)).toEqual([ben.id]);
		}
		expect(d.tags).toEqual([2]);
		w.schlange = undefined;
	});

	test('liest Paperless gerade einen Stapel ein, steht das Tag dort noch minutenlang: Der Haken bleibt trotzdem', async () => {
		const d = brief();
		await alles();
		w.schlange = [];
		await dok.gesehen_setzen([d.id], true, anna);
		await spaeter();
		for (let i = 0; i < 3; i++) await dok.nachziehen();
		expect([d.tags, (await dok.zahlen(anna)).neu, w.schlange.length]).toEqual([[2], 0, 1]);
		for (const tun of w.schlange.splice(0)) tun();
		w.schlange = undefined;
		// Auch bei einem alten Beleg, nach dem Kvit sonst nicht mehr jede Minute sieht.
		await db.update(dokument).set({ hinzugefuegtAm: new Date(Date.now() - 60 * 86_400_000) }).where(eq(dokument.id, d.id));
		await dok.nachziehen();
		expect([d.tags, dok.eingang_gewollt(d.id)]).toEqual([[], undefined]);
		// Erst jetzt heißt das Tag wieder, dass es jemand zurückgelegt hat.
		d.tags = [2];
		await dok.nachziehen();
		expect((await dok.zahlen(anna)).neu).toBe(1);
	});

	test('taucht eine kleinere ID erst später auf, wird sie trotzdem gemeldet', async () => {
		// Zwei Einleser in Paperless: Der zweite ist zuerst fertig.
		const spaet = brief();
		w.dokumente.pop();
		const frueh = brief({ id: spaet.id + 1 });
		await alles();
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${frueh.id}`]);
		w.dokumente.push(spaet);
		await alles();
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${frueh.id}`, `/dokument/${spaet.id}`]);
		expect(await von(spaet.id)).toMatchObject({ quelle: 'mail', stand: 'gelesen' });
	});

	test('ein alter Beleg, den jemand zurück in den Eingang legt, meldet sich nicht', async () => {
		w.dokumente[0].tags = [2];
		await alles();
		expect(postfach).toEqual([]);
		expect((await dok.zahlen(anna)).neu).toBe(1);
	});
});

/* Als Einziges hier mit `lauf`: Nur der erste in diesem Prozess sieht jedes Dokument an. */
test('scheitert der volle Durchgang nach dem Start, kommt er nach fünf Minuten wieder und nicht erst in einer Stunde', async () => {
	const d = w.ablegen({ title: 'Alter Brief', content: 'x', tags: [], added: '2026-01-02T09:00:00Z' });
	await dok.aufnehmen();
	// Weder frisch noch offen: Danach sieht Kvit nicht jede Minute.
	await db.update(dokument).set({ stand: 'gelesen', gemeldetAm: new Date(), aufgabe: 'antworten', erledigtAm: new Date(), erledigtAls: 'getan', erledigtGemeldet: true });
	expect(await von(d.id)).toBeDefined();
	w.dokumente.pop();
	w.gestoert = true;
	await expect(lauf()).rejects.toThrow();
	w.gestoert = false;
	for (let i = 0; i < 4; i++) await lauf();
	expect(await von(d.id)).toBeDefined();
	await lauf();
	expect(await von(d.id)).toBeUndefined();
});

describe('An einem alten, erledigten Beleg sieht Kvit binnen einer Minute', () => {
	let ben: dok.Person;
	let alt: ReturnType<typeof brief>;
	beforeEach(async () => {
		ben = await person('ben');
		// Nicht mehr im Posteingang: Darin sieht Kvit ohnehin jede Minute nach.
		alt = brief({ added: '2026-01-02T09:00:00Z', tags: [] });
		await dok.aufnehmen();
		await db.update(dokument).set({ stand: 'gelesen', gemeldetAm: new Date(), aufgabe: 'antworten', erledigtAm: new Date(), erledigtAls: 'getan', erledigtGemeldet: true });
		// Der volle Durchgang nach dem Start ist vorbei, der nächste kommt erst in einer Stunde.
		for (let i = 0; i < 2; i++) await lauf();
	});
	const geaendert = (was: object) => Object.assign(alt, was, { modified: new Date(Date.now() + 60_000).toISOString() });
	test('wenn ihn in Paperless jemand für sich nimmt: Die andere Person sieht ihn nicht mehr', async () => {
		expect(await dok.eines(alt.id, ben)).not.toBeNull();
		geaendert({ owner: 3 });
		await lauf();
		expect([await dok.eines(alt.id, ben), (await dok.eines(alt.id, anna))?.id]).toEqual([null, alt.id]);
	});
	test('wenn ihn dort jemand löscht oder umbenennt', async () => {
		geaendert({ title: 'Neuer Titel' });
		await lauf();
		expect((await von(alt.id)).titel).toBe('Neuer Titel');
		w.dokumente.splice(w.dokumente.indexOf(alt), 1);
		await lauf();
		expect(await von(alt.id)).toBeUndefined();
	});
	test('klemmt die Nachfrage nach einem gelöschten, gehört alles andere trotzdem schon der richtigen Person', async () => {
		const [neuer, auch_weg] = [brief({ tags: [] }), brief({ tags: [] })];
		await dok.aufnehmen();
		// Schon gelesen: Sonst merkt das Lesen, dass es weg ist.
		await db.update(dokument).set({ stand: 'gelesen', gemeldetAm: new Date() });
		for (const d of [alt, auch_weg]) w.dokumente.splice(w.dokumente.indexOf(d), 1);
		Object.assign(neuer, { owner: 3, modified: new Date(Date.now() + 60_000).toISOString() });
		w.stoerung = (weg) => (weg.includes(`/api/documents/${alt.id}/`) ? 503 : undefined);
		await expect(lauf()).rejects.toThrow();
		expect([await dok.eines(neuer.id, ben), await von(auch_weg.id), (await von(alt.id))?.id]).toEqual([null, undefined, alt.id]);
		w.stoerung = undefined;
		await lauf();
		expect(await von(alt.id)).toBeUndefined();
	});
	test('auch wenn jemand siebzigtausend auf einmal ändert', async () => {
		alt.title = 'Neuer Titel';
		await dok.nachziehen(false, Array.from({ length: 70_000 }, (_, i) => i + 1));
		expect((await von(alt.id)).titel).toBe('Neuer Titel');
	});
	test('auch wenn es beim ersten Mal nicht klappt', async () => {
		geaendert({ title: 'Neuer Titel' });
		w.stoerung = (weg) => (im_eingang(weg) ? 503 : undefined);
		await expect(lauf()).rejects.toThrow();
		expect((await von(alt.id)).titel).not.toBe('Neuer Titel');
		w.stoerung = undefined;
		await lauf();
		expect((await von(alt.id)).titel).toBe('Neuer Titel');
	});
});

describe('Der Posteingang in Paperless', () => {
	test('was vor dem Wechsel auf „Alles“ kam, wartet nicht auf die zweite Person', async () => {
		const ben = await person('ben', 'offen');
		const d = brief();
		await alles();
		await umfang_setzen(ben.id, 'alles');
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([]);
	});

	test('scheitert das Wegnehmen, holt es der nächste Abgleich nach', async () => {
		const d = brief();
		await alles();
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? 503 : undefined);
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([2]);
		expect((await dok.zahlen(anna)).neu).toBe(0);
		w.stoerung = undefined;
		await dok.nachziehen();
		expect(d.tags).toEqual([]);
		await dok.nachziehen();
		expect((await dok.zahlen(anna)).neu).toBe(0);
	});

	test('auch nach einem Neustart: Was hier abgehakt ist und dort noch im Eingang liegt, räumt Kvit auf', async () => {
		const [d, offen] = [brief(), brief()];
		await alles();
		await db.insert(gesehen).values({ dokumentId: d.id, benutzerId: anna.id });
		await dok.nachziehen();
		expect([d.tags, offen.tags]).toEqual([[], [2]]);
		expect(await von(d.id)).toMatchObject({ eingang: false });
	});

	const kurz = () => new Promise((r) => setTimeout(r, 5));
	const bulk = (weg: string) => weg.includes('bulk_edit');

	test('scheitert das Zurücklegen, holt es der nächste Abgleich ebenfalls nach', async () => {
		const d = brief();
		await alles();
		await dok.gesehen_setzen([d.id], true, anna);
		expect(d.tags).toEqual([]);
		w.stoerung = (weg) => (bulk(weg) ? 503 : undefined);
		await dok.gesehen_setzen([d.id], false, anna);
		await kurz();
		await dok.nachziehen();
		expect(d.tags).toEqual([]);
		w.stoerung = undefined;
		await kurz();
		await dok.nachziehen();
		expect(d.tags).toEqual([2]);
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([]);
	});

	test('geht nur die Bestätigung verloren, war es trotzdem Kvit: Für die andere Person bleibt es neu', async () => {
		const ben = await person('ben', 'offen');
		const d = rechnung();
		await alles();
		w.stoerung = (weg) => (bulk(weg) ? ((d.tags = []), 504) : undefined);
		await dok.gesehen_setzen([d.id], true, anna);
		w.stoerung = undefined;
		await kurz();
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([anna.id]);
		expect((await dok.zahlen(ben)).neu).toBe(1);
		// Legt es danach jemand in Paperless zurück und nimmt es wieder heraus, war das nicht Kvit.
		await kurz();
		d.tags = [2];
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([]);
		d.tags = [];
		await dok.nachziehen();
		expect((await haken(d.id)).sort()).toEqual([anna.id, ben.id].sort());
	});

	test('überholen sich zwei Aufrufe für dasselbe Dokument, geht kein Haken verloren', async () => {
		const ben = await person('ben', 'alles');
		const d = rechnung();
		await alles();
		w.stoerung = (weg) => (bulk(weg) ? 503 : undefined);
		await dok.gesehen_setzen([d.id], true, anna);
		await dok.gesehen_setzen([d.id], true, ben);
		w.stoerung = undefined;
		// Der Abgleich räumt auf, seine Antwort trödelt. Anna nimmt derweil ihren Haken zurück.
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		let rufe = 0;
		w.unterwegs = (weg) => (bulk(weg) && ++rufe === 1 ? weiter : undefined);
		const abgleich = dok.nachziehen();
		while (rufe === 0) await kurz();
		const tippen = [dok.gesehen_setzen([d.id], true, anna), dok.gesehen_setzen([d.id], false, anna)];
		while ((await haken(d.id)).length > 1) await kurz();
		los();
		await Promise.all([abgleich, ...tippen]);
		await kurz();
		await dok.nachziehen();
		await dok.nachziehen();
		expect(await haken(d.id)).toEqual([ben.id]);
		expect(d.tags).toEqual([2]);
	});

	test('hängt Paperless, wartet niemand am Bildschirm darauf', async () => {
		const d = rechnung();
		await alles();
		let los!: () => void;
		const weiter = new Promise<void>((r) => (los = r));
		w.unterwegs = (weg) => (bulk(weg) ? weiter : undefined);
		const start = Date.now();
		await dok.erledigen(d.id, 'getan', anna);
		await dok.wieder_oeffnen(d.id, anna);
		expect(Date.now() - start).toBeLessThan(10_000);
		expect((await dok.offene(anna)).map((x) => x.id)).toEqual([d.id]);
		los();
		await kurz();
		await dok.nachziehen();
		await dok.felder_nachholen();
		expect(d.custom_fields.map((f) => w.felder.find((x) => x.id === f.field)!.name).sort()).toEqual(['Betrag', 'Fällig am']);
	}, 20_000);

	test('viele auf einmal brauchen einen Aufruf, nicht hundert', async () => {
		const viele = Array.from({ length: 60 }, () => brief());
		await dok.aufnehmen();
		w.aenderungen.length = 0;
		let rufe = 0;
		w.unterwegs = (weg) => void (weg.includes('bulk_edit') && rufe++);
		await dok.gesehen_setzen(viele.map((d) => d.id), true, anna);
		expect(rufe).toBe(1);
		expect(viele.every((d) => d.tags.length === 0)).toBe(true);
		await dok.gesehen_setzen(viele.map((d) => d.id), false, anna);
		expect(viele.every((d) => d.tags.length === 1)).toBe(true);
	});
});

describe('Zusatzfelder in Paperless', () => {
	const felder = (d: { custom_fields: { field: number; value: unknown }[] }) => Object.fromEntries(d.custom_fields.map((f) => [w.felder.find((x) => x.id === f.field)!.name, f.value]));

	test('„Erledigt am“ kommt nach, wenn Paperless beim Abhaken weg war', async () => {
		const d = rechnung();
		await alles();
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? 503 : undefined);
		await dok.erledigen(d.id, 'getan', anna);
		await dok.felder_nachholen().catch(() => {});
		expect(felder(d)).not.toHaveProperty('Erledigt am');
		w.stoerung = undefined;
		await dok.felder_nachholen();
		expect(felder(d)).toMatchObject({ Betrag: 'EUR53.13', 'Erledigt am': tag(0) });
	});

	test('lehnt Paperless es ab, versucht Kvit es nicht ewig', async () => {
		const d = rechnung();
		await alles();
		let rufe = 0;
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? (rufe++, 400) : undefined);
		await dok.erledigen(d.id, 'getan', anna);
		const nach_dem_abhaken = rufe;
		await dok.felder_nachholen();
		expect(rufe).toBe(nach_dem_abhaken);
	});

	test.each([401, 403, 429])('Status %d ist vorübergehend: Es kommt nach, aber nicht jede Minute wieder dran', async (status) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const [d, andere] = [rechnung(), rechnung()];
		await alles();
		let rufe = 0;
		// Nur für dieses eine: Die übrigen gehen trotzdem hinaus.
		let gestoert = true;
		const echt = globalThis.fetch;
		vi.spyOn(globalThis, 'fetch').mockImplementation((u, o) => (gestoert && String(o?.body).includes(`"documents":[${d.id}]`) ? (rufe++, Promise.resolve(new Response('', { status }))) : echt(u, o)));
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? 503 : undefined);
		await dok.erledigen(d.id, 'getan', anna);
		await dok.erledigen(andere.id, 'getan', anna);
		w.stoerung = undefined;
		const start = Date.now();
		rufe = 0;
		for (let minute = 0; minute < 30; minute++) await dok.felder_nachholen(start + minute * 60_000);
		expect(rufe).toBeLessThan(6);
		expect(felder(andere)).toHaveProperty('Erledigt am');
		expect(felder(d)).not.toHaveProperty('Erledigt am');
		gestoert = false;
		await dok.felder_nachholen(start + 24 * 3600_000);
		expect(felder(d)).toMatchObject({ 'Erledigt am': tag(0) });
		vi.restoreAllMocks();
	});

	test('berichtigt, während noch der alte Betrag aussteht: Am Ende steht der neue da', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const d = rechnung();
		w.stoerung = (weg) => (weg.includes('bulk_edit') ? 503 : undefined);
		await alles();
		await dok.berichtigen(d.id, { betrag: 40 }, anna);
		expect((await von(d.id)).betrag).toBe(40);
		w.stoerung = undefined;
		await dok.felder_nachholen();
		await dok.felder_nachholen();
		expect(felder(d)).toMatchObject({ Betrag: 'EUR40.00' });
		vi.restoreAllMocks();
	});

	test('„erledigt“ und gleich „doch offen“ kommen in dieser Reihenfolge an', async () => {
		const d = rechnung();
		await alles();
		let erster = true;
		w.unterwegs = async (weg) => {
			if (!weg.includes('bulk_edit') || !erster) return;
			erster = false;
			await new Promise((r) => setTimeout(r, 60));
		};
		const eins = dok.erledigen(d.id, 'getan', anna);
		await new Promise((r) => setTimeout(r, 15));
		await Promise.all([eins, dok.wieder_oeffnen(d.id, anna)]);
		expect(felder(d)).not.toHaveProperty('Erledigt am');
		expect((await dok.offene(anna)).map((x) => x.id)).toEqual([d.id]);
	});
});

describe('Doppelte Rechnungen', () => {
	const paar = async () => {
		const erste = rechnung({}, 'RE-770');
		await alles();
		const zweite = rechnung({ title: 'Noch einmal RE-770' }, 'RE-770');
		await alles();
		expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
		return { erste, zweite };
	};

	test('liest man die erste noch einmal, bleibt sie offen', async () => {
		const { erste, zweite } = await paar();
		await dok.neu_lesen(erste.id);
		expect((await dok.offene(anna)).map((d) => d.id)).toEqual([erste.id]);
		expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
	});

	test('liest man die zweite noch einmal, bleibt sie die Kopie', async () => {
		const { erste, zweite } = await paar();
		await dok.neu_lesen(zweite.id);
		expect((await dok.offene(anna)).map((d) => d.id)).toEqual([erste.id]);
		expect(await von(zweite.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
	});

	test('wird die offene erste in Paperless gelöscht, steht die zweite unter „Offen“', async () => {
		const { erste, zweite } = await paar();
		w.dokumente = w.dokumente.filter((d) => d.id !== erste.id);
		await dok.nachziehen();
		expect((await dok.offene(anna)).map((d) => d.id)).toEqual([zweite.id]);
		expect(await von(zweite.id)).toMatchObject({ aufgabe: 'ueberweisen', doppeltVon: null });
	});

	test('war die gelöschte erste schon bezahlt, ist auch die zweite erledigt', async () => {
		const { erste, zweite } = await paar();
		await dok.erledigen(erste.id, 'getan', anna);
		const vorher = await von(erste.id);
		w.dokumente = w.dokumente.filter((d) => d.id !== erste.id);
		await dok.nachziehen();
		expect(await dok.offene(anna)).toEqual([]);
		const { erledigtAm, erledigtVon, erledigtAls, erledigtGemeldet } = vorher;
		expect(await von(zweite.id)).toMatchObject({ doppeltVon: null, erledigtAm, erledigtVon, erledigtAls, erledigtGemeldet });
	});

	test('die nächste Monatsrechnung mit derselben Kundennummer ist keine Kopie', async () => {
		// Die Musikschule nennt als Zweck jeden Monat dieselbe Nummer, und der Betrag bleibt gleich.
		const monat = (n: number) => rechnung({ title: `Unterricht ${n}`, created: tag(-30 * n) }, 'Kd 20817');
		const november = monat(1);
		await alles();
		const dezember = monat(0);
		await alles();
		expect((await dok.offene(anna)).map((d) => d.id).sort()).toEqual([november.id, dezember.id]);
		expect(postfach.at(-1)!.text).toMatch(/überweisen/);
	});

	test('eine Mahnung zur selben Rechnung ist keine zweite Aufgabe', async () => {
		const erste = rechnung({ created: tag(-40) }, 'RE-780');
		await alles();
		const mahnung = rechnung({ title: 'Zahlungserinnerung zu RE-780' }, 'RE-780');
		mahnung.fund = { ...mahnung.fund!, kurz: 'Zahlungserinnerung' };
		await alles();
		expect(await von(mahnung.id)).toMatchObject({ aufgabe: null, doppeltVon: erste.id });
	});

	test('drei Fassungen: Alle zeigen auf die erste, und beim Löschen rückt genau eine nach', async () => {
		const { erste, zweite } = await paar();
		const dritte = rechnung({ title: 'Zum dritten Mal RE-77' }, 'RE-770');
		await alles();
		expect(await von(dritte.id)).toMatchObject({ doppeltVon: erste.id });
		w.dokumente = w.dokumente.filter((d) => d.id !== erste.id);
		await dok.nachziehen();
		expect((await dok.offene(anna)).map((d) => d.id)).toEqual([zweite.id]);
		expect(await von(dritte.id)).toMatchObject({ aufgabe: null, doppeltVon: zweite.id });
	});
});

describe('Ein kaputtes Dokument hält die anderen nicht auf', () => {
	test('Paperless liefert eins nicht aus: Das nächste kommt trotzdem', async () => {
		const [kaputt, gut] = [brief(), rechnung()];
		w.stoerung = (weg) => (weg.startsWith(`/api/documents/${kaputt.id}/`) ? 500 : undefined);
		await alles();
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${gut.id}`]);
		expect(await von(kaputt.id)).toMatchObject({ stand: 'wartet', versuche: 1 });
		for (let i = 0; i < 10; i++) await alles();
		expect(await von(kaputt.id)).toMatchObject({ stand: 'ungelesen' });
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${gut.id}`, `/dokument/${kaputt.id}`]);
	});

	test('ist Paperless mitten im Lesen ganz weg, kostet das keinen Versuch', async () => {
		const d = rechnung();
		await dok.aufnehmen();
		w.stoerung = (weg) => (weg.startsWith('/api/documents/') ? 503 : undefined);
		for (let i = 0; i < 12; i++) await dok.wartende_lesen().catch(() => 0);
		w.stoerung = undefined;
		await alles();
		expect(await von(d.id)).toMatchObject({ stand: 'gelesen', aufgabe: 'ueberweisen' });
	});

	test('eine Aufgabe, die in Paperless hängen blieb, hält Scans nicht für immer auf', async () => {
		brief({ quelle: 'folder_consume' });
		w.liest_ein = true;
		await alles();
		await neue_melden(new Date(Date.now() + STAPEL_RUHE_MS));
		expect(postfach).toEqual([]);
		await neue_melden(new Date(Date.now() + 45 * 60_000));
		expect(postfach).toHaveLength(1);
	});

	test('ein gescheitertes Bild bleibt nicht hängen', async () => {
		// Eigene Nummern: Der Zwischenspeicher überlebt den einzelnen Test.
		const d = brief({ id: 9000 });
		w.stoerung = (weg) => (weg.includes('preview') ? 502 : undefined);
		await expect(seite_als_bild(d.id, 1, 300)).rejects.toThrow('502');
		w.stoerung = undefined;
		expect((await seite_als_bild(d.id, 1, 300))?.art).toBe('image/webp');
		// Ein Seitenwunsch, der keiner ist, darf nichts zeichnen.
		expect(await seite_als_bild(d.id, Number.NaN, 300)).toBeNull();
		expect(await seite_als_bild(d.id, 1.5, 300)).toBeNull();
	});

	test('sieben Belege zugleich: Keinem wird die Datei unter der Hand weggeräumt', async () => {
		const viele = Array.from({ length: 9 }, (_, i) => brief({ id: 9100 + i }));
		const bilder = await Promise.all(viele.map((d) => seite_als_bild(d.id, 1, 400)));
		expect(bilder.every((b) => b?.art === 'image/webp')).toBe(true);
	});
});

describe('Paperless im Großen', () => {
	test('viele Nummern gehen in Portionen hinaus, und jede kommt genau einmal zurück', async () => {
		const viele = Array.from({ length: 620 }, () => brief({ created: '2026-12-01' }));
		const laengen: number[] = [];
		w.unterwegs = (weg) => void (weg.includes('id__in') && laengen.push(weg.length));
		const r = await mehrere(viele.map((d) => d.id));
		expect(new Set(r.map((d) => d.id)).size).toBe(620);
		expect(r).toHaveLength(620);
		expect(Math.max(...laengen)).toBeLessThan(2000);
	});

	test('ohne Antwort gelten die alten Stammdaten weiter', async () => {
		w.gestoert = true;
		await expect(stammdaten(true)).rejects.toThrow('503');
		expect((await stammdaten()).arten.size).toBeGreaterThan(0);
	});
});

test('niemand bekommt etwas von einem Dokument, das ihm nicht gehört', async () => {
	await person('ben', 'alles');
	const d = rechnung({ owner: 3 });
	await alles();
	expect(an('ben')).toEqual([]);
	expect(an('anna')).toHaveLength(1);
	await dok.gesehen_setzen([d.id], true, anna);
	expect(d.tags).toEqual([]);
});
