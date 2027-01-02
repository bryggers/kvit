/**
 * Jede Person bekommt nur, was sie in Paperless sehen darf, auf jedem Weg der
 * App. Der Bestand hat unverwechselbare Namen, Beträge und Texte, und geprüft
 * wird die ganze Antwort als Text: So fällt auch auf, was jemand später dazubaut.
 */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import * as dok from '#lib/server/dokumente';
import { neue_melden } from '#lib/server/melden';
import { stammdaten } from '#lib/server/paperless';
import { load as rahmen } from '../src/routes/+layout.server';
import { actions as ablage, load as ablage_laden } from '../src/routes/ablage/+page.server';
import { GET as alle } from '../src/routes/ablage/alle/+server';
import { GET as mehr } from '../src/routes/ablage/mehr/+server';
import { GET as themen } from '../src/routes/ablage/themen/+server';
import { load as absender_laden } from '../src/routes/absender/[wer]/+page.server';
import { load as ausgaben_laden } from '../src/routes/ausgaben/+page.server';
import { actions as beleg, load as beleg_laden } from '../src/routes/dokument/[id]/+page.server';
import { GET as bild } from '../src/routes/dokument/[id]/bild/[seite]/+server';
import { GET as datei } from '../src/routes/dokument/[id]/datei/+server';
import { GET as mini } from '../src/routes/dokument/[id]/mini/+server';
import { load as seiten_laden } from '../src/routes/dokument/[id]/seiten/+page.server';
import { actions as neu, load as neu_laden } from '../src/routes/neu/+page.server';
import { actions as offen, load as offen_laden } from '../src/routes/offen/+page.server';
import { GET as offen_mehr } from '../src/routes/offen/mehr/+server';
import { load as suche_laden } from '../src/routes/suche/+page.server';
import { IBANS, LEER, type Dok, type Welt } from '../werkzeuge/probewelt/welt';
import { fangen, leeren, person, postfach, register_neu, welt_an, welt_aus } from './hilfe';

/** Woran man erkennt, dass etwas von diesen Dokumenten durchkam. Jahre und Beträge kommen sonst nirgends vor. */
const ANNAS = ['Blaubeer', 'blaubeer', 'Himbeergeist', '717,17', '717.17', '1987', 'Trennung', 'Preiselbeer'];
const NIEMANDS = ['Phantom', 'phantom', 'Irrlicht', '818,18', '818.18', '1988'];
const LOHN = ['2.929,29', '2929,29', '2929.29', '3.131,31', '3131,31', '3131.31', 'Auszahlung'];

let w: Welt;
let anna: dok.Person;
let ben: dok.Person;
/** Annas alte, Annas neue mit offener Überweisung, die eines Kontos ohne Namen, beide Lohnabrechnungen. */
let annas: Dok[];
let niemands: Dok;
let lohn: Dok[];

beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' });
	w.themen.push({ id: 10, name: 'Haus' }, { id: 11, name: 'Trennung' }, { id: 12, name: 'Phantomthema' });
	const geld = (x: number) => [{ field: 7, value: `EUR${x.toFixed(2)}` }];
	for (let i = 1; i <= 4; i++) w.ablegen({ title: `Rechnung ${1000 + i}`, absender: 'Becker', art: 'Rechnung', content: 'Becker\nWartung', tags: [10], created: `2026-0${i}-05`, custom_fields: geld(20 + i) });
	const alt = w.ablegen({ title: 'Blaubeerakte (717,17 €)', absender: 'Kanzlei Blaubeer', art: 'Rechnung', content: 'Himbeergeist und Wartung', tags: [10, 11], created: '1987-07-07', custom_fields: geld(717.17), owner: 3 });
	niemands = w.ablegen({ title: 'Phantompapier (818,18 €)', absender: 'Phantom GmbH', art: 'Rechnung', content: 'Irrlicht und Wartung', tags: [12], created: '1988-08-08', custom_fields: geld(818.18), owner: 77 });
	lohn = [
		w.ablegen({ title: 'Lohn Mai (2.929,29 €)', absender: 'Muster AG', art: 'Lohnabrechnung', content: 'Muster AG\nAuszahlung 2.929,29\nWartung', tags: [], created: '2026-05-28', custom_fields: geld(2929.29), owner: 3 }),
		w.ablegen({ title: 'Lohn Juni 3.131,31 EUR', absender: 'Muster AG', art: 'Lohnabrechnung', content: 'Muster AG\nAuszahlung 3.131,31\nWartung', tags: [], created: '2026-06-28', custom_fields: geld(3131.31) })
	];
	[anna, ben] = [await person('anna'), await person('ben')];
	await stammdaten(true);
	await dok.aufnehmen();
	// Und eins, das Kvit selbst führt.
	const offen_neu = w.ablegen({ title: 'Blaubeerrechnung', absender: 'Preiselbeer KG', art: 'Rechnung', tags: [2, 11], owner: 3, created: new Date().toISOString().slice(0, 10), added: new Date(Date.now() - 300_000).toISOString(), content: `Preiselbeer KG\nRechnung RE-7\nEndbetrag 717,17 EUR\nBitte überweisen\nIBAN ${IBANS.feger}`, fund: { ...LEER, kurz: 'Himbeergeist', zahlweise: 'ueberweisen', betrag: 717.17, betrag_wortlaut: '717,17 EUR', waehrung: 'EUR', zahlung_wortlaut: 'Bitte überweisen', frist_tage: 9, iban: IBANS.feger, zweck: 'RE-7' } });
	annas = [alt, offen_neu];
	await stammdaten(true);
	await dok.aufnehmen();
	await dok.wartende_lesen();
	register_neu();
});
afterAll(welt_aus);

const formular = (f: Record<string, string>) => new Request('https://kvit.test/', { method: 'POST', body: new URLSearchParams(f) });
const ereignis = (weg: string, p: dok.Person, params: object = {}, request?: Request) => ({ locals: { benutzer: p }, depends: () => {}, cookies: { get: () => undefined }, setHeaders: () => {}, url: new URL(`https://kvit.test${weg}`), params, request }) as never;
/** Was der Browser zu sehen bekäme, samt dem, was erst nachkommt. */
async function antwort(tun: () => unknown): Promise<string> {
	const { wert, wurf } = await fangen(tun);
	if (wurf) return `Fehler ${wurf.status} ${wurf.body?.message ?? wurf.location ?? ''}`;
	if (wert instanceof Response) return `${wert.status} ${(wert.headers.get('content-type') ?? '').includes('json') ? await wert.text() : `${(await wert.arrayBuffer()).byteLength} Bytes`}`;
	const fertig: Record<string, unknown> = {};
	for (const [k, v] of Object.entries((wert ?? {}) as object)) fertig[k] = v instanceof Promise ? await v : v;
	return JSON.stringify(fertig).replace(/\u00a0/g, ' ');
}

/** Jeder Weg, der etwas zeigt, mit Filtern, die auf das Fremde zielen. */
const FILTER = ['', 'zeit=1987', 'zeit=1987-07', 'zeit=1988', 'zeit=2026', 'absender=2', 'absender=3', 'absender=0', 'art=typ-1', 'art=typ-5', 'art=lohn', 'art=typ-0', 'thema=10', 'thema=11', 'thema=12', 'thema=11&zeit=1987'];
const WER = ['becker', 'kanzlei-blaubeer', 'preiselbeer', 'phantom', 'muster'];
const WORTE = ['wartung', 'blaubeer', 'himbeergeist', '717,17', '1987', 'trennung', 'irrlicht', 'phantom', 'auszahlung', '2.929,29', 'muster', 'lohn', '7.7.1987'];
function wege(p: dok.Person): [string, () => unknown][] {
	const ids = w.dokumente.map((d) => d.id);
	return [
		['Rahmen', () => rahmen(ereignis('/', p))],
		['Neu', () => neu_laden(ereignis('/neu', p))],
		['Offen', () => offen_laden(ereignis('/offen', p))],
		['Erledigt', () => offen_laden(ereignis('/offen?ansicht=erledigt', p))],
		['Erledigt weiter', () => offen_mehr(ereignis('/offen/mehr?vor=2099-01-01T00:00:00.000Z_999999', p))],
		...FILTER.flatMap((f): [string, () => unknown][] => [
			[`Ablage ${f}`, () => ablage_laden(ereignis(`/ablage?${f}`, p))],
			[`Ablage weiter ${f}`, () => mehr(ereignis(`/ablage/mehr?${f}`, p))],
			[`Ablage alle ${f}`, () => alle(ereignis(`/ablage/alle?${f}`, p))]
		]),
		[`Themen`, () => themen(ereignis(`/ablage/themen?ids=${ids.join()}`, p))],
		...WER.flatMap((wer): [string, () => unknown][] => [
			[`Absender ${wer}`, () => absender_laden(ereignis(`/absender/${wer}`, p, { wer }))],
			[`Absender weiter ${wer}`, () => mehr(ereignis(`/ablage/mehr?wer=${wer}`, p))],
			[`Absender alle ${wer}`, () => alle(ereignis(`/ablage/alle?wer=${wer}`, p))]
		]),
		...['', 'jahr=1987', 'jahr=1988', 'jahr=2026', 'jahr=2026&monat=05', 'jahr=1987&monat=07'].map((q): [string, () => unknown] => [`Ausgaben ${q}`, () => ausgaben_laden(ereignis(`/ausgaben?${q}`, p))]),
		// Ein leeres Suchwort steht in der Antwort, das eigene auch: Das hat die Person ja selbst getippt.
		...WORTE.map((q): [string, () => unknown] => [`Suche ${q}`, async () => ({ ...((await suche_laden(ereignis(`/suche?q=${encodeURIComponent(q)}`, p))) as object), suche: '' })]),
		...ids.flatMap((id): [string, () => unknown][] => [
			...['/neu', '/ablage', '/ablage?zeit=1987', '/suche?q=wartung', '/absender/muster'].map((von): [string, () => unknown] => [
				`Beleg ${id} aus ${von}`,
				async () => {
					const d = (await beleg_laden(ereignis(`/dokument/${id}?von=${encodeURIComponent(von)}`, p, { id: String(id) }))) as Record<string, unknown>;
					// Wer die Lohnabrechnung selbst geöffnet hat, sieht das Blatt und seinen Titel. In allem daneben steht der Betrag nicht.
					return lohn.some((x) => x.id === id) ? { ...d, titel: '', unter: '', angaben: { ...(d.angaben as object), titel: '' } } : d;
				}
			]),
			[`Seiten ${id}`, () => seiten_laden(ereignis(`/dokument/${id}/seiten?von=/suche?q=wartung`, p, { id: String(id) }))]
		])
	];
}
/** Ein Jahr zählt nur für sich: In einer Uhrzeit in Millisekunden steckt irgendwann auch „1987“. */
const enthaelt = (text: string, worte: string[]) => worte.filter((x) => (/^\d+$/.test(x) ? new RegExp(`(?<!\\d)${x}(?!\\d)`).test(text) : text.includes(x)));

describe('Was jede Person zu sehen bekommt', () => {
	// Beide Reihenfolgen: Manches merkt sich Kvit zwischen zwei Aufrufen.
	test.each([['erst Anna', true], ['erst Ben', false]])('nirgends etwas von anderen, %s', async (_name, anna_zuerst) => {
		const funde: string[] = [];
		const gesehen = new Set<string>();
		for (const p of anna_zuerst ? [anna, ben, anna, ben] : [ben, anna, ben]) {
			for (const [name, tun] of wege(p)) {
				const text = await antwort(tun);
				if (p === anna) for (const x of enthaelt(text, ANNAS)) gesehen.add(x);
				// Wonach jemand selbst gefragt hat, steht auch in der Antwort.
				for (const x of enthaelt(text, [...NIEMANDS, ...LOHN, ...(p === ben ? ANNAS : [])]).filter((x) => !name.includes(x))) funde.push(`${p.benutzername}, ${name}: „${x}“`);
			}
		}
		expect(funde).toEqual([]);
		// Sonst prüfte das oben nichts: Bei Anna steht alles davon irgendwo.
		expect([...gesehen].sort()).toEqual(['1987', '717,17', '717.17', 'Blaubeer', 'Himbeergeist', 'Preiselbeer', 'Trennung', 'blaubeer']);
	});

	test('für die andere Person ist es, als gäbe es das Dokument nicht', async () => {
		const wie = async (id: number, p: dok.Person) => {
			const params = { id: String(id), seite: '1' };
			const aus = [];
			for (const tun of [
				() => beleg_laden(ereignis(`/dokument/${id}`, p, params)),
				() => seiten_laden(ereignis(`/dokument/${id}/seiten`, p, params)),
				() => bild(ereignis(`/dokument/${id}/bild/1`, p, params)),
				() => datei(ereignis(`/dokument/${id}/datei`, p, params)),
				() => datei(ereignis(`/dokument/${id}/datei?original=1`, p, params)),
				() => mini(ereignis(`/dokument/${id}/mini`, p, params)),
				() => themen(ereignis(`/ablage/themen?ids=${id}`, p)),
				() => ablage.papierkorb!(ereignis('/ablage', p, {}, formular({ ids: String(id) }))),
				() => ablage.themen!(ereignis('/ablage', p, {}, formular({ ids: String(id), dazu: '10', weg: '11', neu: '' }))),
				() => neu.gesehen!(ereignis('/neu', p, {}, formular({ ids: String(id) }))),
				() => offen.erledigen!(ereignis('/offen', p, {}, formular({ id: String(id), als: 'getan' }))),
				...['aendern', 'gesehen', 'ungesehen', 'dran', 'lesen', 'artikel', 'einraeumen', 'ausraeumen', 'zuordnen', 'vergessen'].map((a) => () => beleg[a]!(ereignis(`/dokument/${id}`, p, params, formular({ titel: 'X', betrag: '1', nie: 'ja', nr: '1' }))))
			]) aus.push((await antwort(tun)).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'EBEN').replace(/"stand":\d+,"lauf":"\w+"/g, 'STAND').replaceAll(String(id), 'NR'));
			return aus;
		};
		const erfunden = await wie(4711, ben);
		for (const d of [...annas, niemands]) expect(await wie(d.id, ben), d.title).toEqual(erfunden);
		expect(await wie(niemands.id, anna)).toEqual(await wie(4711, anna));
		// Und geändert hat sich daran nichts.
		expect(annas.map((d) => [d.title, d.owner, d.tags])).toEqual([['Blaubeerakte (717,17 €)', 3, [10, 11]], ['Blaubeerrechnung', 3, [2, 11]]]);
		expect([w.papierkorb, (await dok.offene(anna)).map((d) => d.id)]).toEqual([[], [annas[1].id]]);
	});

	test('wechselt der Besitzer, gilt es ab dem nächsten Lauf überall, in beide Richtungen', async () => {
		const bei = async (p: dok.Person) => {
			const da = new Set<string>();
			for (const [name, tun] of wege(p)) for (const x of enthaelt(await antwort(tun), ANNAS)) if (!name.includes(x)) da.add(x);
			return da.size;
		};
		expect(await bei(ben)).toBe(0);
		for (const d of annas) d.owner = null;
		await dok.nachziehen(true);
		register_neu();
		expect(await bei(ben)).toBe(await bei(anna));
		for (const d of annas) d.owner = 3;
		await dok.nachziehen(true);
		register_neu();
		expect(await bei(ben)).toBe(0);
	});

	test('Mitteilungen gehen nur an sie, und zum Lohn steht nie ein Betrag darin', async () => {
		lohn.push(w.ablegen({ title: 'Lohn Juli (2.929,29 €)', absender: 'Muster AG', art: 'Lohnabrechnung', content: 'Auszahlung 2.929,29', tags: [2], added: new Date(Date.now() - 300_000).toISOString() }));
		await dok.aufnehmen();
		await dok.wartende_lesen();
		await neue_melden();
		const an = (name: string) => postfach.filter((x) => x.an === name).map((x) => `${x.titel} ${x.text}`.replace(/\u00a0/g, ' ')).join('\n');
		expect(enthaelt(an('ben'), ANNAS)).toEqual([]);
		expect(enthaelt(an('anna'), ANNAS).length).toBeGreaterThan(0);
		expect(enthaelt(an('anna') + an('ben'), LOHN)).toEqual([]);
		expect(an('ben')).toContain('Muster AG');
	});
});
