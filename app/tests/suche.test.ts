/** Die Suche: Wortteile, Beträge und Tage, alles in einer Frage, und nie etwas, das jemand nicht sehen darf. */
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { OHNE_FILTER } from '#lib/ablage';
import { gefunden, liste_laden } from '#lib/server/ablage';
import type { Person } from '#lib/server/dokumente';
import { stammdaten } from '#lib/server/paperless';
import { fundstelle, stellen_zur_suche, suchworte } from '#lib/server/suche';
import { nachbarn } from '#lib/server/zeilen';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, register_neu, welt_an, welt_aus } from './hilfe';

let w: Welt;
let anna: Person;
let ben: Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	w.felder.push({ id: 7, name: 'Betrag', data_type: 'monetary' });
	w.themen.push({ id: 10, name: 'Garten' });
	const legen = (title: string, absender: string, art: string, content: string, mehr: object = {}) => w.ablegen({ title, absender, art, content, tags: [], ...mehr });
	legen('Schornsteinfeger Lüders: Rechnung (38,20 €)', 'Schornsteinfeger Lüders', 'Rechnung', 'Überprüfung Kaminofen\nEndbetrag 38,20 €', { created: '2025-03-21', custom_fields: [{ field: 7, value: 'EUR38.20' }] });
	legen('Police 2026', 'Nordlicht Versicherungen', 'Vertrag', 'Ihre Privathaftpflichtversicherung\nVersicherungsnummer 4711-0815', { created: '2026-02-01', tags: [10] });
	legen('Einladung', 'TSV Musterdorf', 'Brief', 'Wir grillen im Garten.\nBitte bis zum 12. Juni anmelden.', { created: '2026-05-20' });
	legen('Lohn Mai', 'Muster AG', 'Lohnabrechnung', 'Entgeltabrechnung\nAuszahlung 2.540,18\nGartenzulage 12,00', { created: '2026-05-28', owner: 3 });
	[anna, ben] = [await person('anna'), await person('ben')];
	await stammdaten(true);
	register_neu();
});
afterAll(welt_aus);

const suche = async (q: string, p = anna, f = OHNE_FILTER) => {
	const t = await gefunden(p, q, f);
	return { vorn: t.vorn.map((x) => x.unter), im_text: t.im_text.map((x) => x.unter) };
};

describe('Worte', () => {
	test('was zählt und was nicht', () => {
		expect(suchworte('  Müller   GROSS straße müller ')).toEqual(['muller', 'gross', 'strasse']);
		expect(suchworte('38,20 € „Garten“ (alt)?')).toEqual(['38,20', 'garten', 'alt']);
		expect(suchworte(' € ')).toEqual([]);
		expect(suchworte('38,20€ Schornsteinfeger, Becker. (24.12.) 24.12.2026. EURO 5G §')).toEqual(['38,20', 'schornsteinfeger', 'becker', '24.12.', '24.12.2026', '5g', '§']);
		expect(suchworte('€38,20 $12,00 EUR5 Euro')).toEqual(['38,20', '12,00', '5']);
		expect(suchworte('a b c d e f g h i j')).toHaveLength(8);
	});
});

describe('findet', () => {
	test('Wortteile in Absender und Titel, auch ohne Umlaut', async () => {
		expect((await suche('schornst')).vorn).toEqual(['Rechnung']);
		expect((await suche('luders')).vorn).toEqual(['Rechnung']);
	});
	test('mitten im Wort im Text, und zeigt die Stelle', async () => {
		const t = await gefunden(anna, 'haftpflicht', OHNE_FILTER);
		expect([t.vorn, t.im_text.map((x) => x.unter)]).toEqual([[], ['Police 2026']]);
		expect(t.im_text[0].stelle).toEqual([{ text: 'Ihre Privat', fett: false }, { text: 'haftpflicht', fett: true }, { text: 'versicherung Versicherungsnummer 4711-0815', fett: false }]);
	});
	test('Betrag, Jahr, Tag, Art und Thema', async () => {
		expect((await suche('38,20')).vorn).toEqual(['Rechnung']);
		expect((await suche('38')).vorn).toEqual(['Rechnung']);
		// Steht er nicht im Titel, genügt das Feld: ganz, oder nur die Euro.
		w.ablegen({ title: 'Quittung', absender: 'Teehaus', art: 'Beleg', content: 'x', tags: [], created: '2024-02-02', custom_fields: [{ field: 7, value: 'EUR1071.40' }] });
		register_neu();
		for (const q of ['1071', '1.071', '1071,40', '1.071,40', '1071.40', '1071,40 €', '1071,40€', '1071€', '1071,40EUR', '1071,40.']) expect((await suche(q)).vorn, q).toEqual(['Quittung']);
		for (const q of ['107', '071', '1071,4', '1071,41', '1072']) expect((await suche(q)).vorn, q).toEqual([]);
		expect((await suche('2025')).vorn).toEqual(['Rechnung']);
		expect((await suche('21.3.')).vorn).toEqual(['Rechnung']);
		expect((await suche('1.2.2026')).vorn).toEqual(['Police 2026']);
		expect((await suche('vertrag')).vorn).toEqual(['Police 2026']);
	});
	test('jedes Wort muss vorkommen, egal wo', async () => {
		expect(await suche('schornst kaminofen')).toEqual({ vorn: [], im_text: ['Rechnung'] });
		expect(await suche('schornst 2026')).toEqual({ vorn: [], im_text: [] });
		expect(await suche('garten')).toEqual({ vorn: ['Police 2026'], im_text: ['Lohn Mai', 'Einladung'] });
	});
	test('ein kurzes gilt im Text nur neben einem längeren, allein stünde es überall', async () => {
		w.ablegen({ title: 'Rechnung 8', absender: 'Becker', art: 'Rechnung', content: 'TV-Gerät, zwei Jahre Garantie\nMitverwaltung', tags: [] });
		w.ablegen({ title: 'Rechnung 9', absender: 'Becker', art: 'Rechnung', content: 'Lampe, zwei Jahre Garantie', tags: [] });
		register_neu();
		expect((await suche('tv garantie')).im_text).toEqual(['Rechnung 8']);
		// Hervorgehoben ist nur das lange, sonst wäre es auch „Mi[tv]erwaltung“.
		expect((await gefunden(anna, 'tv garantie', OHNE_FILTER)).im_text[0].stelle!.filter((x) => x.fett).map((x) => x.text)).toEqual(['Garantie']);
		expect(await gefunden(anna, 'tv', OHNE_FILTER)).toMatchObject({ zahl: 0, zu_kurz: true });
		expect(await gefunden(anna, 'ts', OHNE_FILTER)).toMatchObject({ zahl: 1, vorn: [{ unter: 'Einladung' }], zu_kurz: true });
	});
	test('nur, was die Filter übrig lassen, und zählt, was noch zur Wahl steht', async () => {
		expect(await suche('garten', anna, { ...OHNE_FILTER, zeit: '2026-02' })).toEqual({ vorn: ['Police 2026'], im_text: [] });
		const t = await gefunden(anna, 'garten', OHNE_FILTER);
		expect(t.auswahl.art.map((x) => `${x.name} ${x.zahl}`)).toEqual(['Brief 1', 'Lohnabrechnung 1', 'Vertrag 1']);
	});
	test('wer passt, steht zum Antippen da', async () => {
		expect((await gefunden(anna, 'schornst', OHNE_FILTER)).absender).toEqual([{ schluessel: 'schornsteinfeger-luders', name: 'Schornsteinfeger Lüders', zahl: 1 }]);
		expect((await gefunden(anna, 'garten', OHNE_FILTER)).absender).toEqual([]);
	});
	test('ein Filter lässt sich umstellen, ohne ihn erst wegzunehmen', async () => {
		const t = await gefunden(anna, 'garten', { ...OHNE_FILTER, art: 'typ-7' });
		expect([t.zahl, t.auswahl.art.length, t.auswahl.zeit.length]).toEqual([1, 3, 1]);
	});
	test('ein gekürzter Name im Titel führt zum richtigen Absender, und die Zahl ist die auf dessen Seite', async () => {
		w.ablegen({ title: 'Rechnung', absender: 'Regenbogen Versand', art: 'Rechnung', content: 'x', tags: [], created: '2026-01-01' });
		for (const t of ['Regenbogen Vers', 'Regenbogen Versand Gm']) w.ablegen({ title: `PayPal: ${t}`, absender: 'PayPal', art: 'Beleg', content: 'x', tags: [], created: '2026-01-02' });
		register_neu();
		const [wer] = (await gefunden(anna, 'versand gm', OHNE_FILTER)).absender.concat((await gefunden(anna, 'regenbogen', OHNE_FILTER)).absender);
		expect(wer).toMatchObject({ zahl: 3 });
		expect((await liste_laden(anna, OHNE_FILTER, wer.schluessel)).zahl).toBe(3);
	});
	test('nichts Leeres: ohne ein Wort ist nichts gefunden', async () => {
		expect(await gefunden(anna, ' € ', OHNE_FILTER)).toMatchObject({ zahl: 0 });
	});
});

describe('verrät nichts', () => {
	test('Fremdes findet niemand, auch nicht über den Text', async () => {
		expect((await suche('garten', ben)).im_text).toEqual(['Einladung']);
		expect((await suche('entgelt', ben)).im_text).toEqual([]);
	});
	test('zum Lohn steht nie ein Stück Text da', async () => {
		const t = await gefunden(anna, 'gartenzulage', OHNE_FILTER);
		expect(t.im_text).toMatchObject([{ unter: 'Lohn Mai', stelle: null, betrag: null }]);
	});
});

describe('neben dem Beleg', () => {
	const neben = async (id: number, q = 'garten') => (await nachbarn(`/suche?q=${q}`, id, anna))?.gruppen.map((g) => [g.name, g.zeilen.map((z) => z.id)]);
	test('bleibt der Beleg in der Liste, auch wenn ihn jemand berichtigt hat und die Worte nicht mehr passen', async () => {
		const [rechnung, police, einladung, lohn] = w.dokumente.map((d) => d.id);
		expect(await neben(police)).toEqual([['Absender und Titel', [police]], ['Im Text', [lohn, einladung]]]);
		w.dokumente.find((d) => d.id === einladung)!.content = 'Wir grillen.';
		register_neu();
		// Wo er dem Datum nach hingehört: Mit den Pfeiltasten geht es dann weiter.
		expect(await neben(einladung)).toEqual([['Absender und Titel', [einladung, police]], ['Im Text', [lohn]]]);
		// Neben einem anderen fehlt er, und ohne andere Treffer steht dort keine Liste.
		expect(await neben(police)).toEqual([['Absender und Titel', [police]], ['Im Text', [lohn]]]);
		expect(await neben(rechnung, 'gibtesnicht')).toEqual([]);
	});
	test('auch hinter dem hundertsten Treffer', async () => {
		const viele = Array.from({ length: 130 }, (_, i) => w.ablegen({ title: `Garten ${i}`, content: 'x', tags: [], created: '2023-01-01' }).id);
		register_neu();
		const ids = (await neben(viele[0]))!.flatMap(([, l]) => l as number[]);
		expect([ids.length, ids.at(-1)]).toEqual([101, viele[0]]);
	});
});

describe('auch ohne Paperless', () => {
	test('sucht dann nur in den Angaben und sagt es', async () => {
		await gefunden(anna, 'x', OHNE_FILTER);
		w.gestoert = true;
		const t = await gefunden(anna, 'garten', OHNE_FILTER);
		expect([t.ohne_text, t.vorn.length, t.im_text.length]).toEqual([true, 1, 0]);
		w.gestoert = false;
		// Was scheiterte, merkt sie sich nicht.
		expect((await gefunden(anna, 'garten', OHNE_FILTER)).ohne_text).toBe(false);
	});
	test('kennt Paperless die alte Fassung nicht mehr, geht es über die neue', async () => {
		w.stoerung = (weg) => (weg.includes('text=') && weg.includes('page_size=1&') ? 406 : undefined);
		expect((await suche('haftpflicht')).im_text).toEqual(['Police 2026']);
	});
});

describe('die Fundstelle', () => {
	const text = (t: string, ...worte: string[]) => fundstelle(t, worte)?.map((s) => (s.fett ? `[${s.text}]` : s.text)).join('');
	test('zeigt das längste Wort und alles Gesuchte in der Nähe', () => {
		expect(text('Rechnung 2026\n\nWir haben  Ihre\nWaschmaschine am 3. Mai 2026 repariert.', '2026', 'waschmaschine')).toBe('Rechnung [2026] Wir haben Ihre [Waschmaschine] am 3. Mai [2026] repariert.');
	});
	test('beginnt mitten im Text an einem Wort', () => {
		const lang = `${'Vorne steht noch viel anderes. '.repeat(20)}Der Zähler steht im Keller. ${'Danach auch. '.repeat(20)}`;
		const t = text(lang, 'zahler')!;
		expect(t.startsWith('… ')).toBe(true);
		expect(t).toContain('Der [Zähler] steht im Keller.');
		expect(t.length).toBeLessThan(140);
	});
	test('steht jedes Wort in einer eigenen Zeile, beginnt sie auch dort an einem Wort', () => {
		expect(text(`${'Posten\n'.repeat(30)}Zähler`, 'zahler')).toMatch(/^… (?:Posten )+\[Zähler\]$/);
	});
	test('auch vor einem Treffer steht, dass vorn etwas fehlt', () => {
		expect(text(`${'x'.repeat(60)} kaltwasser zahler`, 'kaltwasser', 'zahler')).toBe('… [kaltwasser] [zahler]');
	});
	test('Umlaute, ß und Umbrüche verrutschen nichts', () => {
		expect(text('Große  Straße\n5, Übergröße', 'strasse')).toBe('Große [Straße] 5, Übergröße');
		expect(text('Übergrößenträger', 'grosse')).toBe('Über[größe]nträger');
	});
	test('steht es nicht da, gibt es keine', () => {
		expect(fundstelle('nichts davon', ['zahn'])).toBeNull();
		expect(fundstelle('', ['zahn'])).toBeNull();
	});
});

test('wer aus der Suche kommt, sieht das Gesuchte auf dem Papier, sonst nicht', async () => {
	const id = w.dokumente[0].id;
	const stellen = await stellen_zur_suche(id, '/suche?q=kaminofen%20endbetrag');
	expect(stellen.map((s) => [s.was, s.seite])).toEqual([['suche', 1], ['suche', 1]]);
	for (const s of stellen) expect([s.x, s.y, s.b, s.h].every((x) => x > 0 && x < 1)).toBe(true);
	expect(await stellen_zur_suche(id, '/ablage')).toEqual([]);
	expect(await stellen_zur_suche(id, '/suche?q=ab')).toEqual([]);
	w.gestoert = true;
	expect(await stellen_zur_suche(4711, '/suche?q=kaminofen')).toEqual([]);
});
