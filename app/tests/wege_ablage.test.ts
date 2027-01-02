/** Ablage, Suche, Ausgaben und „Alles von …“, wie der Browser sie aufruft: auch mit falschen Eingaben, für Fremde und ohne Paperless. */
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest';
import * as dok from '#lib/server/dokumente';
import { stammdaten } from '#lib/server/paperless';
import { actions as ablage, load as ablage_laden } from '../src/routes/ablage/+page.server';
import { GET as alle } from '../src/routes/ablage/alle/+server';
import { GET as mehr } from '../src/routes/ablage/mehr/+server';
import { GET as themen } from '../src/routes/ablage/themen/+server';
import { load as absender_laden } from '../src/routes/absender/[wer]/+page.server';
import { load as ausgaben_laden } from '../src/routes/ausgaben/+page.server';
import { actions as beleg, load as beleg_laden } from '../src/routes/dokument/[id]/+page.server';
import { load as seiten_laden } from '../src/routes/dokument/[id]/seiten/+page.server';
import { load as suche_laden } from '../src/routes/suche/+page.server';
import type { Dok, Welt } from '../werkzeuge/probewelt/welt';
import { fangen, leeren, person, register_neu, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: dok.Person;
let ben: dok.Person;
let geheim: Dok;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' });
	w.themen.push({ id: 10, name: 'Haus' });
	const papier = (created: string, absender: string, betrag: string, mehr: object = {}) => w.ablegen({ title: 'Rechnung', absender, art: 'Rechnung', content: `${absender} Heizkessel`, tags: [10], created, custom_fields: [{ field: 7, value: betrag }], ...mehr });
	for (let i = 1; i <= 60; i++) papier(`2026-0${1 + (i % 5)}-${String(1 + (i % 27)).padStart(2, '0')}`, 'Becker', `EUR${i}.00`);
	papier('2025-04-01', 'PayPal', 'EUR9.00', { title: 'PayPal: Becker GmbH', art: 'Beleg' });
	geheim = papier('2026-06-01', 'Praxis Dr. Roth', 'EUR80.00', { owner: 3 });
	[anna, ben] = [await person('anna'), await person('ben')];
	await stammdaten(true);
	await dok.aufnehmen();
	register_neu();
});
afterAll(welt_aus);

const formular = (f: Record<string, string>) => new Request('https://kvit.test/', { method: 'POST', body: new URLSearchParams(f) });
const ereignis = (weg: string, p = anna, mehr_dazu: object = {}) => ({ locals: { benutzer: p }, depends: () => {}, url: new URL(`https://kvit.test${weg}`), params: {}, ...mehr_dazu }) as never;
const holen = async (tun: (e: never) => unknown, weg: string, p = anna) => (await ((await tun(ereignis(weg, p))) as Response).json()) as any;
const tun = async (welche: keyof typeof ablage, f: Record<string, string>, p = anna) => (await fangen(() => ablage[welche]!(ereignis('/ablage', p, { request: formular(f) })))).wert as any;

describe('Die Liste', () => {
	test('kommt in Stücken zu fünfzig, und „Alle“ meint auch, was noch nicht geladen ist', async () => {
		const erste = (await ablage_laden(ereignis('/ablage?zeit=2026'))) as any;
		expect([erste.zahl, erste.zeilen.length, erste.weiter]).toEqual([61, 50, true]);
		const zweite = await holen(mehr, '/ablage/mehr?zeit=2026&seite=2');
		expect([zweite.zeilen.length, zweite.weiter]).toEqual([11, false]);
		expect(new Set([...erste.zeilen, ...zweite.zeilen].map((z: any) => z.id)).size).toBe(61);
		expect((await holen(alle, '/ablage/alle?zeit=2026')).dokumente).toHaveLength(61);
		expect((await holen(alle, '/ablage/alle?zeit=2026', ben)).dokumente).toHaveLength(60);
		for (const s of ['0', '-3', 'x', '1e9']) expect((await holen(mehr, `/ablage/mehr?seite=${s}`)).zahl, s).toBe(62);
	});
	test('eine alte Adresse mit Suchwort führt in die Suche', async () => {
		expect((await fangen(() => ablage_laden(ereignis('/ablage?q=zahn&zeit=2026')) as Promise<any>)).wurf).toMatchObject({ status: 307, location: '/suche?q=zahn&zeit=2026' });
	});
	test('mehr als zweihundert wählt niemand auf einmal aus: Dann kommt nur die Zahl', async () => {
		for (let i = 0; i < 150; i++) w.ablegen({ title: `x${i}`, content: 'x', tags: [] });
		register_neu();
		expect(await holen(alle, '/ablage/alle')).toEqual({ zahl: 212, dokumente: [] });
	});
});

describe('Alles von einem', () => {
	const laden = (wer: string, q = '', p = anna) => fangen(() => absender_laden(ereignis(`/absender/${wer}${q}`, p, { params: { wer } })) as Promise<any>);
	test('auch was über einen Zahlungsdienst an ihn ging', async () => {
		const { wert } = await laden('becker');
		expect(wert).toMatchObject({ name: 'Becker', zahl: 61, gewaehlt: {} });
		expect((await holen(alle, '/ablage/alle?wer=becker&zeit=2025')).dokumente.map((d: any) => d.name)).toEqual(['PayPal']);
	});
	test('den Absender-Filter aus der Adresse gibt es hier nicht, er steht schon fest', async () => {
		expect((await laden('becker', '?absender=4711')).wert.zahl).toBe(61);
	});
	test('kam das Letzte von ihm eben in den Papierkorb, geht es zurück statt auf eine Fehlerseite', async () => {
		const getan = await tun('papierkorb', { ids: String(geheim.id) });
		expect(getan).toMatchObject({ zahl: 1 });
		expect((await laden('praxis-dr-roth', '?von=%2Fausgaben%3Fjahr%3D2026')).wurf).toMatchObject({ status: 303, location: '/ausgaben?jahr=2026' });
		expect((await laden('praxis-dr-roth', '?von=https://boese.example')).wurf).toMatchObject({ status: 303, location: '/neu' });
		// Auch über einen Beleg dazwischen: Der liegt vielleicht selbst im Papierkorb.
		expect((await laden('praxis-dr-roth', `?von=${encodeURIComponent(`/dokument/${geheim.id}?von=/ablage`)}`)).wurf).toMatchObject({ status: 303, location: '/ablage' });
		expect(await tun('zurueckholen', { auftrag: getan.auftrag }, ben)).toEqual({ zahl: 0 });
		expect(await tun('zurueckholen', { auftrag: getan.auftrag })).toEqual({ zahl: 1 });
		expect((await laden('praxis-dr-roth', '?von=/ausgaben')).wert.zahl).toBe(1);
	});
	test('wer nichts von ihm sehen darf, erfährt nicht, dass es ihn gibt', async () => {
		expect((await laden('praxis-dr-roth')).wert.zahl).toBe(1);
		expect((await laden('praxis-dr-roth', '', ben)).wurf?.status).toBe(404);
		expect((await laden('gibt-es-nicht', '', ben)).wurf).toEqual((await laden('praxis-dr-roth', '', ben)).wurf);
		expect(await holen(mehr, '/ablage/mehr?wer=praxis-dr-roth', ben)).toMatchObject({ zahl: 0, zeilen: [] });
		expect(await holen(alle, '/ablage/alle?wer=praxis-dr-roth', ben)).toMatchObject({ zahl: 0 });
	});
});

describe('Aktionen an mehreren', () => {
	test('nur echte Nummern, und Fremdes zählt nicht', async () => {
		for (const ids of ['', 'abc', '-1,1e3', ' ', '99999999999999']) expect(await tun('papierkorb', { ids }), ids).toMatchObject({ status: 404 });
		expect(await tun('papierkorb', { ids: String(geheim.id) }, ben)).toMatchObject({ status: 404 });
		const getan = await tun('papierkorb', { ids: `${geheim.id},1,2` }, ben);
		expect(getan).toMatchObject({ zahl: 2 });
		expect(await tun('zurueckholen', { auftrag: getan.auftrag }, ben)).toEqual({ zahl: 2 });
		expect(await tun('zurueckholen', {}, ben)).toEqual({ zahl: 0 });
	});
	test('was Paperless nicht mag, steht als Satz da', async () => {
		const satz = async (status: number) => {
			w.stoerung = (_weg, methode) => (methode === 'PATCH' ? status : undefined);
			return (await tun('themen', { ids: '1', dazu: '', weg: '10', neu: '' })) as { status: number; data: { fehler: string } };
		};
		expect(await satz(403)).toMatchObject({ status: 403, data: { fehler: 'Das Konto von Kvit darf das in Paperless nicht.' } });
		expect(await satz(404)).toMatchObject({ status: 404, data: { fehler: 'Dieses Dokument gibt es nicht mehr.' } });
		expect(await satz(400)).toMatchObject({ status: 422, data: { fehler: 'Paperless hat das nicht angenommen.' } });
		expect(await satz(500)).toMatchObject({ status: 502, data: { fehler: 'Paperless antwortet gerade nicht.' } });
	});
	test('auch beim Berichtigen eines Dokuments von vor Kvit', async () => {
		w.stoerung = (_weg, methode) => (methode === 'PATCH' ? 500 : undefined);
		const r = await fangen(() => beleg.aendern!(ereignis('/dokument/1', anna, { params: { id: '1' }, request: formular({ titel: 'Neu' }) })));
		expect(r.wert).toMatchObject({ status: 502, data: { fehler: 'Paperless antwortet gerade nicht.' } });
		w.stoerung = undefined;
		expect((await fangen(() => beleg.aendern!(ereignis('/dokument/1', ben, { params: { id: String(geheim.id) }, request: formular({ titel: 'Neu' }) })))).wurf?.status).toBe(404);
	});
	test('die Themen zu Fremdem verrät der Weg nicht', async () => {
		expect((await holen(themen, `/ablage/themen?ids=${geheim.id},1`)).dokumente).toBe(2);
		expect((await holen(themen, `/ablage/themen?ids=${geheim.id},1`, ben)).dokumente).toBe(1);
	});
	test('hochladen: nur, was wirklich ein PDF oder ein Foto ist', async () => {
		const senden = async (...dateien: [string, string][]) => {
			const f = new FormData();
			for (const [name, text] of dateien) f.append('datei', new File([text], name));
			f.append('datei', 'nur Text');
			return (await fangen(() => ablage.hinzufuegen!(ereignis('/ablage', anna, { request: new Request('https://kvit.test/', { method: 'POST', body: f }) })))).wert;
		};
		expect(await senden(['a.pdf', '%PDF-1.7 …'], ['b.pdf', '%PDF-1.4 …'])).toEqual({ zahl: 2, angenommen: [0, 1], fehler: null });
		expect(await senden(['bild.jpg', '<svg onload=alert(1)>'])).toMatchObject({ status: 422 });
		expect(await senden()).toMatchObject({ status: 400 });
	});
});

describe('Suche und Ausgaben', () => {
	test('finden, und jede Person nur das Ihre', async () => {
		const suche = async (q: string, p = anna) => (await suche_laden(ereignis(`/suche?q=${encodeURIComponent(q)}`, p))) as any;
		expect((await suche('heizkessel roth')).treffer.zahl).toBe(1);
		expect((await suche('heizkessel roth', ben)).treffer.zahl).toBe(0);
		expect(await suche('   ')).toMatchObject({ suche: '', treffer: null });
		expect((await suche('x'.repeat(5000))).suche).toHaveLength(200);
	});
	test('ein Jahr oder Monat, das keins ist, führt zum jüngsten', async () => {
		const seite = async (q: string) => ((await ausgaben_laden(ereignis(`/ausgaben?${q}`))) as any).seite;
		for (const q of ['', 'jahr=x', 'jahr=20266', 'jahr=1999', 'jahr=2026&monat=13', 'monat=0']) expect(await seite(q), q).toMatchObject({ jahr: '2026', monat: null });
		expect(await seite('jahr=2025&monat=04')).toMatchObject({ jahr: '2025', monat: '2025-04', zahl: 1 });
	});
	test('ohne Paperless steht überall da, woran es liegt', async () => {
		register_neu();
		w.gestoert = true;
		expect(await suche_laden(ereignis('/suche?q=becker'))).toMatchObject({ fehler: 'Paperless antwortet gerade nicht.' });
		expect(await ausgaben_laden(ereignis('/ausgaben'))).toMatchObject({ fehler: 'Paperless antwortet gerade nicht.', seite: null });
		expect((await fangen(() => absender_laden(ereignis('/absender/becker', anna, { params: { wer: 'becker' } })) as Promise<any>)).wurf?.status).toBe(502);
	});
});

test('bricht die Antwort von Paperless mittendrin ab, steht das auch da und nicht „Interner Fehler“', async () => {
	const sonst = globalThis.fetch;
	const halb = vi.fn(async (...[ziel, wie]: Parameters<typeof fetch>) => (String(ziel).includes('ordering=id') ? new Response('{"count":61,"results":[') : sonst(ziel, wie)));
	vi.stubGlobal('fetch', halb);
	register_neu();
	for (const seite of [ablage_laden(ereignis('/ablage')), suche_laden(ereignis('/suche?q=becker')), ausgaben_laden(ereignis('/ausgaben'))]) expect(await seite).toMatchObject({ fehler: 'Paperless antwortet gerade nicht.' });
	vi.unstubAllGlobals();
	expect(halb).toHaveBeenCalled();
	expect(await ablage_laden(ereignis('/ablage'))).toMatchObject({ fehler: null, zahl: 62 });
});

describe('Vom Beleg weiter', () => {
	const laden = async (id: number, von: string, p = anna) => (await fangen(() => beleg_laden(ereignis(`/dokument/${id}?von=${encodeURIComponent(von)}`, p, { params: { id: String(id) } })) as Promise<any>)).wert;
	test('die Liste daneben ist die, aus der man kam', async () => {
		expect((await laden(1, '/ablage?zeit=2026')).liste).toMatchObject({ titel: 'Ablage' });
		expect((await laden(1, '/absender/becker')).liste.titel).toBe('Becker');
		expect((await laden(1, '/suche?q=heizkessel')).liste.gruppen.map((g: any) => g.name)).toEqual(['Im Text']);
		// Von einem anderen Beleg, von den Ausgaben oder von irgendwo: keine.
		for (const von of ['/ausgaben?jahr=2026', '/dokument/2', 'https://boese.example/']) expect((await laden(1, von)).liste?.titel ?? 'keine', von).toMatch(/^(keine|Neu)$/);
	});
	test('passt es nach dem Berichtigen nicht mehr zum Filter, bleibt es an seinem Platz in der Liste', async () => {
		const ids = async () => (await laden(5, '/ablage?absender=1&zeit=2026')).liste.gruppen.flatMap((g: any) => g.zeilen).map((z: any) => z.id);
		const vorher = await ids();
		w.dokumente.find((d) => d.id === 5)!.correspondent = 2;
		register_neu();
		expect(await ids()).toEqual(vorher);
		// Ganz ohne Liste daneben gibt es auch keine mit nur diesem einen.
		expect((await laden(5, '/ablage?absender=4711')).liste.gruppen).toEqual([]);
	});
	test('beim Berichtigen steht kein Absender zur Wahl, von dem nur jemand anderes etwas sieht', async () => {
		expect((await laden(1, '/ablage')).wahl.absender).toContain('Praxis Dr. Roth');
		expect((await laden(1, '/ablage', ben)).wahl.absender).toEqual(['Becker', 'PayPal']);
	});
	test('zu Vertraulichem steht auch nicht da, es hätte keinen Betrag', async () => {
		const lohn = w.ablegen({ title: 'Lohn Mai', art: 'Lohnabrechnung', content: 'x', tags: [], custom_fields: [{ field: 7, value: 'EUR900.00' }] });
		await stammdaten(true);
		register_neu();
		expect((await laden(lohn.id, '/ablage')).angaben).toMatchObject({ betrag: null, betrag_text: null, ohne_betrag: true });
		expect((await laden(1, '/ablage')).angaben).toMatchObject({ betrag: 1, ohne_betrag: false });
	});
	test('Beleg und Liste nennen denselben Betrag, auch wenn Kvit ihn nicht selbst gelesen hat', async () => {
		const neu = w.ablegen({ title: 'Quittung (12,50 €)', absender: 'Becker', art: 'Beleg', content: 'x', tags: [], added: new Date().toISOString() });
		await dok.aufnehmen();
		register_neu();
		expect((await dok.eines(neu.id, anna))!.betrag).toBeNull();
		const zeile = ((await ablage_laden(ereignis('/ablage'))) as any).zeilen.find((z: any) => z.id === neu.id);
		expect((await laden(neu.id, '/ablage')).angaben).toMatchObject({ betrag: 12.5, betrag_text: zeile.betrag });
	});
	test('was noch dazugehört, zählt nur, was diese Person sieht', async () => {
		expect((await laden(1, '/ablage')).dazu).toEqual({ absender: { schluessel: 'becker', name: 'Becker', zahl: 61 }, themen: [{ wert: '10', name: 'Haus', zahl: 62 }] });
		expect((await laden(1, '/ablage', ben)).dazu.themen).toEqual([{ wert: '10', name: 'Haus', zahl: 61 }]);
		// Der Einzige seiner Art führt nirgendwohin.
		expect((await laden(geheim.id, '/ablage')).dazu.absender).toBeNull();
	});
	test('auf dem ganzen Original ist gelb, wonach gesucht wurde', async () => {
		const s = async (von: string) => ((await seiten_laden(ereignis(`/dokument/1/seiten?von=${encodeURIComponent(von)}`, anna, { params: { id: '1' } }))) as any).stellen.map((x: any) => x.was);
		expect(await s('/suche?q=heizkessel')).toEqual(['suche']);
		expect(await s('/ablage')).toEqual([]);
	});
});
