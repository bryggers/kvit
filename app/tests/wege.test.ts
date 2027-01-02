/** Die Wege, wie der Browser sie aufruft: Seiten, Aktionen und Dateien, auch mit falschen Eingaben und ohne Paperless. */
import { register_nachziehen } from '#lib/server/register';
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, pushAnmeldung } from '#lib/server/db/schema';
import * as dok from '#lib/server/dokumente';
import { geld, zusammen } from '#lib/dokument';
import { neue_melden } from '#lib/server/melden';
import { stammdaten } from '#lib/server/paperless';
import { lauf } from '#lib/server/takt';
import { anmelden as mithoeren } from '#lib/server/live';
import { paperless_stand } from '#lib/server/metriken';
import type { OffenZeile } from '#lib/server/zeilen';
import { load as ablage_laden } from '../src/routes/ablage/+page.server';
import { GET as mehr } from '../src/routes/ablage/mehr/+server';
import { actions as beleg, load as beleg_laden } from '../src/routes/dokument/[id]/+page.server';
import { GET as bild } from '../src/routes/dokument/[id]/bild/[seite]/+server';
import { GET as datei } from '../src/routes/dokument/[id]/datei/+server';
import { GET as mini } from '../src/routes/dokument/[id]/mini/+server';
import { load as neu_laden, actions as neu } from '../src/routes/neu/+page.server';
import { load as offen_laden, actions as offen } from '../src/routes/offen/+page.server';
import { POST as push_anmelden } from '../src/routes/push/anmelden/+server';
import { POST as push_einstellen } from '../src/routes/push/einstellen/+server';
import { IBANS, LEER, type Welt } from '../werkzeuge/probewelt/welt';
import { fangen, leeren, person, postfach, welt_an, welt_aus, register_neu } from './hilfe';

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
const alles = async () => {
	await dok.aufnehmen();
	await dok.nachziehen();
	await dok.wartende_lesen();
	await neue_melden();
};
let nr = 0;
const rechnung = (mehr = {}, fund = {}) => {
	const zweck = `RE-${2000 + ++nr}`;
	return w.ablegen({
		absender: 'Schornsteinfeger Lüders', art: 'Rechnung', title: `Rechnung ${zweck}`, added: vorhin(5),
		content: `Schornsteinfeger Lüders\nRechnung ${zweck}\nEndbetrag 53,13 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`,
		fund: { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 53.13, waehrung: 'EUR', zahlung_wortlaut: 'überweisen', frist_tage: 9, iban: IBANS.feger, zweck, ...fund },
		...mehr
	});
};
const von = async (id: number) => (await db.select().from(dokument).where(eq(dokument.id, id)))[0];
const formular = (f: Record<string, string>) => new Request('https://kvit.test/', { method: 'POST', body: new URLSearchParams(f) });
const ereignis = (mehr: object) => ({ locals: { benutzer: anna }, depends: () => {}, url: new URL('https://kvit.test/'), params: {}, ...mehr }) as never;
const status = async (tun: () => unknown) => {
	const { wert, wurf } = await fangen(tun);
	return wurf?.status ?? (wert as { status?: number })?.status ?? 200;
};

/** So antwortet, was geklappt hat und sonst nichts zu sagen hat (server/live.ts). */
const NUMMER = { stand: expect.any(Number), lauf: expect.any(String) };

describe('Der Beleg', () => {
	const laden = (id: number | string, p = anna) => fangen(() => beleg_laden(ereignis({ params: { id: String(id) }, locals: { benutzer: p } })) as Promise<any>);

	test('zeigt Überweisung und GiroCode', async () => {
		const d = rechnung();
		await alles();
		const { wert } = await laden(d.id);
		expect(wert).toMatchObject({ name: 'Schornsteinfeger Lüders', fuehrt: true, gesehen: false, offen: { aufgabe: 'ueberweisen' }, ueberweisung: { iban: IBANS.feger, betrag_kopie: '53,13' } });
		expect(wert.ueberweisung.code.n).toBeGreaterThan(20);
	});

	test('steht auch da, wenn Paperless gerade nicht antwortet', async () => {
		const d = rechnung();
		await alles();
		await register_nachziehen();
		w.gestoert = true;
		expect((await laden(d.id)).wert).toMatchObject({ ueberweisung: { iban: IBANS.feger } });
		// Einer von vor Kvit steht im Register.
		expect((await laden(1)).wert).toMatchObject({ fuehrt: false, offen: null });
		// Nur wenn Kvit gerade erst startet, weiß es davon noch nichts. Das sagt die Seite auch.
		register_neu();
		expect((await laden(1)).wurf).toMatchObject({ status: 502, body: { message: 'Paperless antwortet gerade nicht.' } });
	});

	test('lädt bei jeder Live-Meldung neu, auch einer von vor Kvit: Er lässt sich hier ändern', async () => {
		const d = rechnung();
		await alles();
		const haengt_an = async (id: number) => {
			const an: string[] = [];
			await beleg_laden(ereignis({ params: { id: String(id) }, depends: (x: string) => void an.push(x) }));
			return an;
		};
		expect([await haengt_an(d.id), await haengt_an(1)]).toEqual([['app:dokumente'], ['app:dokumente']]);
	});

	test('gibt es nicht oder gehört jemand anderem: beides 404', async () => {
		const d = rechnung({ owner: 3 });
		await alles();
		const ben = await person('ben');
		for (const id of ['0', '-1', 'abc', '1e1', ' 1', '99999999999999', '4711', '']) expect((await laden(id)).wurf?.status, id).toBe(404);
		expect((await laden(d.id, ben)).wurf?.status).toBe(404);
		expect((await laden(d.id)).wert.name).toBe('Schornsteinfeger Lüders');
	});

	test('zwei Absender gleichen Namens stehen einmal zur Auswahl', async () => {
		w.absender.push({ id: 50, name: 'Doppelt' }, { id: 51, name: 'Doppelt' });
		for (const correspondent of [50, 51]) w.ablegen({ title: 'x', content: 'x', tags: [], correspondent });
		const d = rechnung();
		await stammdaten(true);
		await alles();
		const { absender } = (await laden(d.id)).wert.wahl;
		expect(absender.filter((n: string) => n === 'Doppelt')).toHaveLength(1);
	});

	const aendern = (id: number, f: Record<string, string>) => fangen(() => beleg.aendern!(ereignis({ params: { id: String(id) }, request: formular(f) })));

	test.each([
		['53,13', 53.13], ['53,1', 53.1], ['53', 53], ['53.13', 53.13], ['53.5', 53.5], ['1.500', 1500], ['1.234,56', 1234.56], ['1234,5', 1234.5], ['53,13 €', 53.13], ['53,13 Euro', 53.13], ['53 euro', 53], ['EUR 1 500,00', 1500], ['0,50', 0.5]
	])('Betrag „%s“ wird %d', async (eingabe, betrag) => {
		const d = rechnung();
		await alles();
		expect((await aendern(d.id, { betrag: eingabe })).wert).toEqual({});
		expect((await von(d.id)).betrag).toBe(betrag);
		expect(d.custom_fields.find((f) => f.field === w.felder.find((x) => x.name === 'Betrag')!.id)?.value).toBe(`EUR${betrag.toFixed(2)}`);
	});

	test.each(['12,345', '1.23.4', '0.500', 'viel', '-5', '1,2,3', '1.2345', '12345678901234'])('Betrag „%s“ wird abgelehnt, statt etwas zu raten', async (eingabe) => {
		const d = rechnung();
		await alles();
		expect((await aendern(d.id, { betrag: eingabe })).wert).toMatchObject({ status: 400 });
		expect((await von(d.id)).betrag).toBe(53.13);
	});

	test('leerer Betrag und leere Frist nehmen beides weg', async () => {
		const d = rechnung();
		await alles();
		await aendern(d.id, { betrag: '' });
		await aendern(d.id, { faellig: '' });
		expect(await von(d.id)).toMatchObject({ betrag: null, faellig: null });
		expect(d.custom_fields).toEqual([]);
	});

	test('das Original kommt unverändert aus Paperless, aktive Inhalte nur als Download', async () => {
		const d = rechnung();
		await alles();
		d.datei = { art: 'text/html', inhalt: Buffer.from('<p>Original</p>') };
		const wege: string[] = [];
		w.unterwegs = (weg) => void wege.push(weg);
		const r = await datei(ereignis({ params: { id: String(d.id) }, url: new URL('https://kvit.test/datei?original=1') }));
		expect(wege).toContain(`/api/documents/${d.id}/download/?original=true`);
		expect(r.headers.get('content-disposition')).toMatch(/^attachment/);
		expect(r.headers.get('content-type')).toBe('application/octet-stream');
		expect(r.headers.get('cache-control')).toContain('no-store');
		expect(await r.text()).toBe('<p>Original</p>');
	});

	test('Bild, Datei und Miniatur: falsche Seite 404, ohne Paperless 502', async () => {
		const d = rechnung({ id: 9500 });
		await alles();
		const holen = (weg: (e: never) => unknown, mehr = {}) => status(() => weg(ereignis({ params: { id: String(d.id), ...mehr } })));
		for (const seite of ['0', '2', 'abc', '1.5', '-1']) expect(await holen(bild, { seite }), seite).toBe(404);
		expect(await holen(bild, { seite: '1' })).toBe(200);
		expect(await holen(datei)).toBe(200);
		// Am gemeinsamen Computer: Wer sich danach anmeldet, bekommt nichts davon aus dem Speicher des Browsers.
		for (const weg of [bild, mini]) expect(((await weg(ereignis({ params: { id: String(d.id), seite: '1' } }) as never)) as Response).headers.get('vary')).toBe('Cookie');
		w.gestoert = true;
		for (const weg of [datei, mini]) expect(await holen(weg)).toBe(502);
	});
});

describe('Listen', () => {
	test('Offen: Summe je Währung, Rechnungen ohne Betrag extra', async () => {
		rechnung();
		rechnung({ content: 'Example Inc. Invoice, please transfer 12.00 USD now' }, { betrag: 12, waehrung: 'USD', iban: null });
		const ohne = rechnung();
		await alles();
		await db.update(dokument).set({ betrag: null }).where(eq(dokument.id, ohne.id));
		const r = (await offen_laden(ereignis({}))) as { summe: string; ohne_betrag: number };
		expect(r.summe.replace(/\s/g, ' ')).toBe('53,13 € und 12,00 $');
		expect(r.ohne_betrag).toBe(1);
		await db.delete(dokument).where(eq(dokument.waehrung, 'USD'));
		await db.update(dokument).set({ betrag: null });
		expect(await offen_laden(ereignis({}))).toMatchObject({ summe: null, ohne_betrag: 2 });
	});

	test('ist nichts offen, zählt mit, was Kvit nicht lesen konnte: „Nichts offen“ wäre sonst nur geraten', async () => {
		const [unklar, bezahlt] = [rechnung(), rechnung()];
		await alles();
		await db.update(dokument).set({ aufgabe: null, zahlweise: 'unklar' }).where(eq(dokument.id, unklar.id));
		expect(await offen_laden(ereignis({}))).toMatchObject({ unklar: 0 });
		await db.update(dokument).set({ aufgabe: null, zahlweise: 'bezahlt' }).where(eq(dokument.id, bezahlt.id));
		expect(await offen_laden(ereignis({}))).toMatchObject({ gruppen: [], unklar: 1 });
	});

	test('jede Antwort nennt, ab wann Daten sie kennen: Was davor geladen wurde, gilt danach nicht als frisch', async () => {
		const id = String(rechnung().id);
		await alles();
		for (const [laden, hin, zurueck, felder] of [
			[offen_laden, offen.erledigen, offen.oeffnen, { id }],
			[neu_laden, neu.gesehen, neu.ungesehen, { ids: id }]
		] as const) {
			const kennt = async () => ((await laden(ereignis({}))) as { seite_stand: number }).seite_stand;
			let vorgang = {};
			for (const tun of [hin, zurueck]) {
				const davor = await kennt();
				const a = (await tun!(ereignis({ request: formular({ ...felder, ...vorgang }) }))) as { stand: number; vorgang?: string };
				expect(a.stand).toBeGreaterThan(davor);
				expect(await kennt()).toBeGreaterThanOrEqual(a.stand);
				vorgang = { vorgang: a.vorgang };
			}
		}
	});

	test('abhaken, zurücknehmen, doppelt abhaken', async () => {
		const d = rechnung();
		await alles();
		const tun = (name: 'erledigen' | 'oeffnen', f = {}) => fangen(() => offen[name]!(ereignis({ request: formular({ id: String(d.id), ...f }) })));
		const vorgang = (await tun('erledigen')).wert as { vorgang: string };
		expect(vorgang).toMatchObject({ vorgang: (await von(d.id)).erledigtAm!.toISOString() });
		expect((await tun('erledigen')).wert).toMatchObject({ status: 409 });
		expect((await tun('oeffnen', vorgang)).wert).toEqual(NUMMER);
		expect((await von(d.id)).erledigtAm).toBeNull();
		expect((await fangen(() => offen.erledigen!(ereignis({ request: formular({ id: '4711' }) })))).wurf?.status).toBe(404);
	});

	describe('„Rückgängig“ nimmt nur den Haken zurück, den es meint', () => {
		let ben: dok.Person;
		let d: { id: number };
		beforeEach(async () => {
			ben = await person('ben');
			d = rechnung();
			await alles();
		});
		const tun = async (name: 'erledigen' | 'oeffnen', p: dok.Person, vorgang?: string) => {
			// Jeder Haken bekommt seine eigene Millisekunde.
			await new Promise((r) => setTimeout(r, 2));
			return (await fangen(() => offen[name]!(ereignis({ locals: { benutzer: p }, request: formular({ id: String(d.id), ...(vorgang && { vorgang }) }) })))).wert as { vorgang?: string; status?: number; data?: { fehler: string } };
		};
		const haken = async () => (await von(d.id)).erledigtVon;
		/** Was am Beleg steht. „Doch noch offen“ schickt es mit. */
		const am_beleg = async (p: dok.Person) => ((await beleg_laden(ereignis({ params: { id: String(d.id) }, locals: { benutzer: p } }))) as { erledigt: { text: string; vorgang: string } | null }).erledigt;

		test('den eigenen ja, auch zweimal: Vielleicht kam nur die Antwort nicht an', async () => {
			const { vorgang } = await tun('erledigen', anna);
			expect(await tun('oeffnen', anna, vorgang)).toEqual(NUMMER);
			expect(await tun('oeffnen', anna, vorgang)).toEqual(NUMMER);
			expect(await haken()).toBeNull();
		});

		test('nicht den, den inzwischen Ben gesetzt hat', async () => {
			const { vorgang } = await tun('erledigen', anna);
			await tun('oeffnen', ben, vorgang);
			await tun('erledigen', ben);
			expect(await tun('oeffnen', anna, vorgang)).toMatchObject({ status: 409, data: { fehler: 'Das hat inzwischen Ben abgehakt.' } });
			expect(await haken()).toBe(ben.id);
		});

		test('auch nicht den eigenen von später', async () => {
			const { vorgang } = await tun('erledigen', anna);
			await tun('oeffnen', anna, vorgang);
			await tun('erledigen', anna);
			expect(await tun('oeffnen', anna, vorgang)).toMatchObject({ status: 409, data: { fehler: 'Das ist inzwischen neu abgehakt.' } });
			expect(await haken()).toBe(anna.id);
		});

		test('ersetzt ihn jemand zwischen Nachsehen und Öffnen, bleibt der neue', async () => {
			await tun('erledigen', anna);
			const alt = (await von(d.id)).erledigtAm!;
			await tun('oeffnen', ben, alt.toISOString());
			await tun('erledigen', ben);
			expect(await dok.wieder_oeffnen(d.id, anna, alt)).toBeNull();
			expect(await dok.wieder_oeffnen(d.id, anna, null)).toBeNull();
			expect(await haken()).toBe(ben.id);
		});

		test('„Doch noch offen“ meint den, der am Beleg dasteht, auch den von jemand anderem', async () => {
			await tun('erledigen', ben);
			const alt = (await am_beleg(anna))!;
			expect(alt.text).toMatch(/^Ben hat überwiesen/);
			expect(await tun('oeffnen', anna, alt.vorgang)).toEqual(NUMMER);
			await tun('erledigen', ben);
			// Früh getippt, und bis es ankommt, ist es schon der nächste.
			expect(await tun('oeffnen', anna, alt.vorgang)).toMatchObject({ status: 409 });
			expect(await haken()).toBe(ben.id);
		});

		test('eine Seite von vor 0.2.1 nennt keinen: Dann bleibt er, und dort steht, dass sie neu laden muss', async () => {
			await tun('erledigen', anna);
			expect(await tun('oeffnen', anna)).toMatchObject({ status: 409, data: { fehler: 'Kvit ist inzwischen neu. Bitte einmal neu laden.' } });
			expect(await haken()).toBe(anna.id);
		});

		test('„Muss ich noch überweisen“ stellt hinein, was nie abgehakt war', async () => {
			await db.update(dokument).set({ aufgabe: null }).where(eq(dokument.id, d.id));
			expect(await tun('oeffnen', anna)).toEqual(NUMMER);
			expect(await von(d.id)).toMatchObject({ aufgabe: 'ueberweisen', erledigtAm: null });
		});
	});

	test('Offen: Die Zeile oben zählt aus den Zeilen, die dastehen. Ohne die abgehakte ist sie gleich kleiner', async () => {
		rechnung();
		rechnung({ content: 'Baumarkt\nRechnung\nBitte überweisen: 12,50 EUR' }, { betrag: 12.5, iban: null });
		await alles();
		const { gruppen } = (await offen_laden(ereignis({}))) as { gruppen: { zeilen: OffenZeile[] }[] };
		const zeilen = gruppen.flatMap((g) => g.zeilen);
		expect(zusammen(zeilen).summe).toBe(geld(65.63));
		expect(zusammen(zeilen.filter((z) => z.betrag !== geld(53.13)))).toEqual({ summe: geld(12.5), ohne_betrag: 0, antworten: 0 });
		expect(zusammen([])).toEqual({ summe: null, ohne_betrag: 0, antworten: 0 });
		// Ein Brief mit einem Betrag darin, etwa ein Angebot, ist nichts zu überweisen.
		expect(zusammen([{ aufgabe: 'antworten', geld: { betrag: 99, waehrung: 'EUR' } }])).toEqual({ summe: null, ohne_betrag: 0, antworten: 1 });
	});

	test('Neu: „Rückgängig“ nimmt nur zurück, was dieser Haken gesetzt hat', async () => {
		const [a, b] = [rechnung(), rechnung()];
		await alles();
		const tun = async (name: 'gesehen' | 'ungesehen', f: Record<string, string>) => (await fangen(() => neu[name]!(ereignis({ request: formular(f) })))).wert as { vorgang: string };
		const offene = async () => ((await neu_laden(ereignis({}))) as { dokumente: { id: number }[] }).dokumente.map((x) => x.id).sort();
		// `a` war schon gesehen, als jemand auf „Alle“ tippte.
		await tun('gesehen', { ids: String(a.id) });
		await new Promise((r) => setTimeout(r, 2));
		const { vorgang } = await tun('gesehen', { ids: `${a.id},${b.id}` });
		expect(await offene()).toEqual([]);
		await tun('ungesehen', { ids: `${a.id},${b.id}`, vorgang });
		expect(await offene()).toEqual([b.id]);
		await tun('ungesehen', { ids: `${a.id},${b.id}` });
		expect(await offene()).toEqual([a.id, b.id].sort());
	});

	test('Neu: nur echte Nummern, und Fremdes bleibt unberührt', async () => {
		const [meins, fremd] = [rechnung(), rechnung({ owner: 4 })];
		await alles();
		const setzen = (ids: string) => fangen(() => neu.gesehen!(ereignis({ request: formular({ ids }) })));
		expect((await setzen('abc,,-1')).wert).toMatchObject({ status: 400 });
		expect((await setzen(`${meins.id},${fremd.id},4711`)).wert).toEqual({ ...NUMMER, ids: String(meins.id), vorgang: expect.stringMatching(/Z$/) });
		expect(await neu_laden(ereignis({}))).toMatchObject({ dokumente: [] });
		expect(fremd.tags).toEqual([2]);
	});

	test('Ablage: Was einem Konto gehört, das es seit eben gibt, sieht niemand sonst', async () => {
		w.konten.push({ id: 9, username: 'cleo' });
		w.ablegen({ title: 'Attest (120,00 €)', art: 'Rechnung', content: 'privat', tags: [], owner: 9 });
		w.ablegen({ title: 'Für alle', content: 'x', tags: [] });
		const laden = (p: dok.Person) => ablage_laden(ereignis({ locals: { benutzer: p }, url: new URL('https://kvit.test/ablage') })) as Promise<any>;
		register_neu();
		const texte = async (p: dok.Person) => JSON.stringify((await laden(p)).zeilen);
		expect(await texte(anna)).toContain('Für alle');
		expect(await texte(anna)).not.toContain('Attest');
		const cleo = await person('cleo');
		await stammdaten(true);
		expect(await texte(cleo)).toContain('Attest');
	});

	test('Ablage: unbekannter Filter ist kein Filter, und ohne Paperless steht da, warum', async () => {
		const laden = (q: string) => ablage_laden(ereignis({ url: new URL(`https://kvit.test/ablage?${q}`) })) as Promise<any>;
		const ohne = { absender: null, art: null, zeit: null, thema: null };
		for (const q of ['art=toString', 'art=__proto__', 'art=constructor', 'art=x', 'absender=-1', 'thema=1e3', 'zeit=2026-13', 'zeit=26']) expect(await laden(q), q).toMatchObject({ filter: ohne, fehler: null, zahl: 1 });
		expect(await laden('art=rechnungen')).toMatchObject({ filter: { ...ohne, art: 'rechnungen' }, gewaehlt: { art: 'Rechnungen' }, zahl: 0 });
		w.gestoert = true;
		expect(await laden('')).toMatchObject({ fehler: null, zahl: 1 });
		register_neu();
		expect(await laden('zeit=2026')).toMatchObject({ zeilen: [], filter: { ...ohne, zeit: '2026' }, auswahl: null, fehler: 'Paperless antwortet gerade nicht.' });
		expect(await status(() => mehr(ereignis({ url: new URL('https://kvit.test/ablage/mehr?seite=2') })))).toBe(502);
	});
});

describe('Mitteilungen auf dem Gerät', () => {
	const schicken = (weg: (e: never) => unknown, koerper: string) => status(() => weg(ereignis({ request: new Request('https://kvit.test/', { method: 'POST', body: koerper }) })));
	const abo = (endpoint: unknown) => JSON.stringify({ anmeldung: { endpoint, keys: { p256dh: 'x', auth: 'y' } }, geraetename: 'iPhone' });

	test('nur an einen Push-Dienst über https, nie an eine Adresse im Haus', async () => {
		const falsch = ['http://192.168.1.1/admin', 'https://192.168.1.1/', 'https://3232235777/', 'https://[::1]/', 'https://localhost:8006/', 'https://paperless/', 'https://drucker.local/', 'https://nas.fritz.box/', 'https://nas.localhost/', 'https://kvit.beispiel.ts.net/', 'https://a:b@example.net/', 'https://example.net:8443/', 'file:///etc/passwd', 'unsinn', '', 7];
		for (const e of falsch) expect(await schicken(push_anmelden, abo(e)), String(e)).toBe(400);
		for (const e of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) expect(await schicken(push_anmelden, abo(e)), e).toBe(200);
		for (const k of ['null', '', '[]', '"x"']) expect(await schicken(push_anmelden, k), k).toBe(400);
		expect(await schicken(push_anmelden, abo('https://web.push.apple.com/abc'))).toBe(200);
		expect(await schicken(push_anmelden, abo('https://web.push.apple.com/abc').replace('"iPhone"', '12'))).toBe(200);
	});

	test('Nachtruhe nur mit echten Stunden und nur für das eigene Gerät', async () => {
		await person('ben');
		const ruhe = (o: object) => schicken(push_einstellen, JSON.stringify({ endpunkt: 'anna', ...o }));
		for (const r of [{ von: 24, bis: 7 }, { von: 22.5, bis: 7 }, { von: '22', bis: 7 }, {}, 'x']) expect(await ruhe({ ruhe: r })).toBe(400);
		expect(await schicken(push_einstellen, 'null')).toBe(400);
		expect(await ruhe({ endpunkt: 'ben', ruhe: { von: 22, bis: 7 } })).toBe(404);
		expect(await ruhe({ ruhe: { von: 22, bis: 7 } })).toBe(200);
		expect((await db.select().from(pushAnmeldung)).map((g) => [g.endpunkt, g.ruheVon])).toEqual(expect.arrayContaining([['anna', 22], ['ben', null]]));
	});
});

describe('Ein Lauf', () => {
	test('meldet auch, was schon gelesen ist, wenn ein anderer Schritt klemmt', async () => {
		const d = rechnung();
		await dok.aufnehmen();
		await dok.wartende_lesen();
		w.stoerung = (weg) => (weg.includes('is_in_inbox') ? 500 : undefined);
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(lauf()).rejects.toThrow('500');
		expect(postfach.map((p) => p.pfad)).toEqual([`/dokument/${d.id}`]);
		expect(paperless_stand().fehler).toContain('500');
		// Offene Seiten zeigen „Paperless antwortet nicht“ und sollen es auch wieder vergessen, einmal je Wechsel.
		w.stoerung = undefined;
		await dok.nachziehen(true);
		let gemeldet = 0;
		const weghoeren = mithoeren(() => gemeldet++);
		await lauf();
		expect(paperless_stand().fehler).toBeNull();
		expect(gemeldet).toBeGreaterThan(0);
		gemeldet = 0;
		await lauf();
		expect(gemeldet).toBe(0);
		weghoeren();
		vi.restoreAllMocks();
	});
});
