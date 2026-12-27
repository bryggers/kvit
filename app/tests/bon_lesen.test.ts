/** Kassenbons: was aus dem Gelesenen wird, wie das Bild geteilt wird und was überhaupt danach aussieht. */
import { describe, expect, test } from 'vitest';
import { bon_kennung, bon_pruefen, packung_lesen } from '#lib/server/lesen/bon';
import { vielleicht_bon } from '#lib/server/bons';
import { streifen_breite, streifen_teilen } from '#lib/server/seiten';
import { adresse_glatt, menge_eingabe, menge_text, passende, sachen } from '#lib/styr';
import { kassenbon, posten } from '../werkzeuge/probewelt/welt';

const bon = (zeilen: ReturnType<typeof posten>[], mehr: Partial<ReturnType<typeof kassenbon>['bon'] & object> = {}) => ({ ...kassenbon({ laden: 'NordKauf', zeilen }).bon!, ...mehr });

describe('Aus dem Gelesenen werden Posten', () => {
	test('dreimal dieselbe Zeile ist dreimal dasselbe', () => {
		const g = bon_pruefen(bon([posten('JOGHURT NATUR', 0.59, 'Joghurt'), posten('BROT', 2.1, 'Brot'), posten('Joghurt  Natur', 0.59, 'Joghurt'), posten('JOGHURT NATUR', 1.18, 'Joghurt', { anzahl: 2 })]), []);
		expect(g.posten.map((p) => [p.nr, p.text, p.anzahl, p.preis])).toEqual([
			[1, 'JOGHURT NATUR', 4, 2.36],
			[2, 'BROT', 1, 2.1]
		]);
	});

	test('ein anderer Einzelpreis ist etwas anderes, und Gewogenes bleibt immer für sich', () => {
		const g = bon_pruefen(bon([posten('KAESE', 1.99, 'Käse'), posten('KAESE', 2.49, 'Käse'), posten('AUFSCHNITT', 2.0, 'Wurst', { gewicht_kg: 0.1 }), posten('AUFSCHNITT', 2.0, 'Wurst', { gewicht_kg: 0.1 })]), []);
		expect(g.posten.map((p) => p.nr)).toEqual([1, 2, 3, 4]);
		expect(g.posten[2]).toMatchObject({ anzahl: 1, gewicht: 0.1 });
	});

	test('Pfand und Rabatt zählen zur Summe, aber nicht zum Einkauf', () => {
		const g = bon_pruefen(bon([posten('SAFT', 1.1, 'Saft'), posten('PFAND', 0.25, 'Pfand', { art: 'pfand' }), posten('COUPON', -0.35, 'Rabatt', { art: 'rabatt' })]), []);
		expect(g).toMatchObject({ summe: 1, stimmt: true });
		expect(g.posten.map((p) => p.text)).toEqual(['SAFT']);
	});

	test('Storniertes war nicht in der Tasche', () => {
		const milch = posten('H-MILCH 3,5%', 1.19, 'Milch');
		const lesen = (...zeilen: ReturnType<typeof posten>[]) => {
			const g = bon_pruefen(bon(zeilen), []);
			return [g.posten.map((p) => `${p.nr} ${p.anzahl} ${p.text} ${p.preis}`), g.unklar];
		};
		const raus = (text: string, preis: number, art: 'storno' | 'ware' | 'rabatt' | 'pfand' = 'storno') => posten(text, -preis, 'x', { art });
		expect(lesen(milch, milch, raus('H-Milch 3,5 %', 1.19))).toEqual([['1 1 H-MILCH 3,5% 1.19'], false]);
		// Ganz heraus: Die anderen rücken nach, denn die Nummern zählen, was da ist.
		expect(lesen(milch, posten('BUTTER', 1.99, 'Butter'), raus('STORNO H-MILCH', 1.19))).toEqual([['1 1 BUTTER 1.99'], false]);
		expect(lesen(posten('CHIPS', 3.98, 'Chips', { anzahl: 2 }), raus('CHIPS', 1.99, 'ware'))).toEqual([['1 1 CHIPS 1.99'], false]);
		expect(lesen(posten('HACK', 4.2, 'Hack', { gewicht_kg: 0.42 }), posten('HACK', 3.1, 'Hack', { gewicht_kg: 0.31 }), raus('HACK', 4.2))).toEqual([['1 1 HACK 3.1'], false]);
		// Ohne Namen sagt es der Preis, wenn ihn nur einer hat.
		expect(lesen(milch, posten('BUTTER', 1.99, 'Butter'), raus('Zeilenstorno', 1.99))).toEqual([['1 1 H-MILCH 3,5% 1.19'], false]);
		expect(lesen(milch, posten('BROT', 1.19, 'Brot'), raus('Zeilenstorno', 1.19))).toEqual([['1 1 H-MILCH 3,5% 1.19', '2 1 BROT 1.19'], true]);
		// Passt der Preis nicht, rät Kvit nicht. Und einer umsonst ist trotzdem in der Tasche.
		expect(lesen(milch, raus('H-MILCH 3,5%', 0.5))).toEqual([['1 1 H-MILCH 3,5% 1.19'], true]);
		expect(lesen(milch, milch, raus('H-MILCH 3,5%', 1.19, 'rabatt'))).toEqual([['1 2 H-MILCH 3,5% 2.38'], false]);
		// Leergut nimmt der Laden zurück, das ist kein Storno.
		expect(lesen(milch, raus('LEERGUT RÜCKNAHME', 3.1, 'pfand'), raus('LEERGUT RUECKNAHME', 1.5, 'rabatt'))).toEqual([['1 1 H-MILCH 3,5% 1.19'], false]);
	});

	test('auf den Cent genau, trotz krummer Kommazahlen', () => {
		const zeilen = [posten('A', 0.1, 'a'), posten('B', 0.2, 'b')];
		expect(bon_pruefen(bon(zeilen, { summe: 0.3 }), []).stimmt).toBe(true);
		expect(bon_pruefen(bon(zeilen, { summe: 0.31 }), []).stimmt).toBe(false);
		expect(bon_pruefen(bon(zeilen, { summe: null }), []).stimmt).toBe(false);
	});

	test('was niemand auf Vorrat hat, bleibt dabei, aber gekennzeichnet', () => {
		const g = bon_pruefen(bon([posten('TULPEN', 2.99, 'Blumen', { art: 'anderes' })]), []);
		expect(g.posten[0]).toMatchObject({ name: 'Blumen', ware: false });
	});

	test('ein Vorschlag gilt nur, wenn es ihn in Styr wirklich gibt', () => {
		const g = bon_pruefen(bon([posten('MILCH', 1, 'Milch', { bekannt: 'milch ' }), posten('SAHNE', 1, 'Sahne', { bekannt: 'Schlagsahne' }), posten('EIS', 1, 'Eis', { bekannt: null })]), ['Milch', 'Butter']);
		expect(g.posten.map((p) => p.vorschlag)).toEqual(['Milch', null, null]);
	});

	test('Unmögliches fällt weg: Preis null, Gewicht null, Tag und Uhrzeit, die es nicht gibt', () => {
		const g = bon_pruefen(bon([posten('GRATIS', 0, 'Probe'), posten('OBST', 1, 'Obst', { gewicht_kg: 0, anzahl: 0 })], { tag: '2026-02-30', uhrzeit: '25:10', laden: '  ' }), []);
		expect(g).toMatchObject({ tag: null, uhrzeit: null, laden: null });
		expect(g.posten).toHaveLength(1);
		expect(g.posten[0]).toMatchObject({ gewicht: null, anzahl: 1 });
		expect(bon_pruefen(bon([], { uhrzeit: '9:05 Uhr' }), []).uhrzeit).toBe('09:05');
	});

	test.each([
		['500 g', 500, 'g'],
		['1,5L', 1.5, 'l'],
		['10 Stück', 10, 'Stück'],
		['10er', 10, 'Stück'],
		['6 x 1,5 l', 9, 'l'],
		['33 cl', 330, 'ml'],
		['0.75 Ltr.', 0.75, 'l']
	])('Packung „%s“', (s, menge, einheit) => expect(packung_lesen(s)).toEqual({ menge, einheit }));
	test.each([null, '', 'groß', '3,5%', '500', '0 g', '2 Blatt', 'ca. 500 g', '500000 g', '9 x 99999 g', '5 constructor'])('keine Packung: „%s“', (s) => expect(packung_lesen(s)).toBeNull());

	test('was Styr nicht annähme, hielte den ganzen Bon auf: Es bleibt gleich draußen', () => {
		const g = bon_pruefen(bon(Array.from({ length: 400 }, (_, i) => posten(`SACHE ${i}`, 1, 'x'.repeat(200), { gewicht_kg: i === 0 ? 0.0001 : null }))), []);
		expect(g.posten).toHaveLength(300);
		expect(g.posten[0]).toMatchObject({ gewicht: null });
		expect(g.posten[0].name).toHaveLength(60);
		expect(g.stimmt).toBe(true);
	});

	test('gleich ist, was sich nur in Zeichen und Umlauten unterscheidet', () => {
		expect(bon_kennung('Knusper-Müsli 500g')).toBe(bon_kennung('KNUSPER MUESLI 500 G'));
		expect(bon_kennung('MILCH 3,5%')).not.toBe(bon_kennung('MILCH 1,5%'));
		expect(['ÆG', 'RØDKÅL', 'Crème'].map(bon_kennung)).toEqual(['AEG', 'ROEDKAAL', 'CREME']);
	});

	test('die Währung nur, wenn es eine ist', () => {
		expect(['EUR', ' dkk', 'Kronen', '€', null].map((waehrung) => bon_pruefen(bon([posten('A', 1, 'a')], { waehrung }), []).waehrung)).toEqual(['EUR', 'DKK', null, null, null]);
	});
});

describe('In Streifen für die KI', () => {
	/** Was die Claude-API ungekürzt ansieht. */
	const passt = (b: number, h: number) => Math.ceil(b / 28) * Math.ceil(h / 28) <= 4784 && Math.max(b, h) <= 2576;

	test('ein kurzer Bon bleibt ganz', () => expect(streifen_teilen(1000, 2000)).toEqual([{ y: 0, h: 2000 }]));

	test.each([
		[1000, 2577],
		[1000, 6000],
		[1000, 16_000],
		[2400, 3400],
		[1417, 9001]
	])('%i × %i: Jeder Streifen passt, nichts fehlt, und keine Zeile ist zerschnitten', (b, h) => {
		const s = streifen_teilen(b, h);
		expect(s.length).toBeGreaterThan(1);
		expect(s.every((x) => passt(b, x.h) && x.h > 0)).toBe(true);
		expect(s[0].y).toBe(0);
		expect(s.at(-1)!.y + s.at(-1)!.h).toBe(h);
		for (let i = 1; i < s.length; i++) expect(s[i - 1].y + s[i - 1].h - s[i].y).toBeGreaterThanOrEqual(88);
	});

	test('ein schmaler Bon wird so scharf wie ein Scan, ein ganzes Blatt nicht zu groß', () => {
		expect(streifen_breite(227)).toBe(1001);
		expect(streifen_breite(100)).toBe(1000);
		expect(streifen_breite(595)).toBe(2400);
	});
});

describe('Was nach einem Kassenbon aussieht', () => {
	const d = (mehr = {}) => ({ titel: 'Scan 0815', kurz: null, absender: null, art: null, aufgabe: null, gelesenMit: 'claude-haiku-5-5', ...mehr });
	const A4 = { verhaeltnis: 297 / 210, breite_mm: 210 };

	test('schmal und lang genügt, auch ohne ein Wort Text', () => {
		const ohne = d({ gelesenMit: 'regel:ohne-text' });
		// Drei Artikel, das Papier ist kaum länger als breit.
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 1.2, breite_mm: 80 })).toBe(true);
		// Eine Visitenkarte ist auch schmal, aber nicht lang.
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 55 / 85, breite_mm: 85 })).toBe(false);
	});
	test('eine Scan-App schneidet auf das Papier zu und nennt keine richtigen Maße: Dann sagt es die Form', () => {
		const ohne = d({ gelesenMit: 'regel:ohne-text' });
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 2.6, breite_mm: 210 })).toBe(true);
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 3, breite_mm: null })).toBe(true);
		// Foto im Hochformat, ein Blatt US Legal.
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 4 / 3, breite_mm: null })).toBe(false);
		expect(vielleicht_bon(ohne, '', { verhaeltnis: 14 / 8.5, breite_mm: 216 })).toBe(false);
	});
	test('auf A4 gescannt sagen es die Worte darauf', () => {
		expect(vielleicht_bon(d(), 'NordKauf\nSUMME EUR 12,00\nGirocard\nBon-Nr. 12\nEs bediente Sie Frau Probst', A4)).toBe(true);
		expect(vielleicht_bon(d(), 'Sehr geehrte Familie Muster, anbei die Summe EUR 12,00 für zwei Artikel.', A4)).toBe(false);
	});
	test('oder der Titel, oder ein Supermarkt als Absender eines Belegs', () => {
		expect(vielleicht_bon(d({ titel: 'Einkauf NordKauf' }), '', null)).toBe(true);
		expect(vielleicht_bon(d({ absender: 'EDEKA Nord', art: 'Beleg' }), '', A4)).toBe(true);
		expect(vielleicht_bon(d({ absender: 'EDEKA Nord', art: 'Brief' }), '', A4)).toBe(false);
		expect(vielleicht_bon(d({ absender: 'Realschule Musterdorf', art: 'Beleg' }), '', A4)).toBe(false);
	});
	test('nie, was zu überweisen ist oder schon eine feste Regel gelesen hat', () => {
		expect(vielleicht_bon(d({ aufgabe: 'ueberweisen', titel: 'Kassenbon' }), '', { verhaeltnis: 3, breite_mm: 80 })).toBe(false);
		expect(vielleicht_bon(d({ gelesenMit: 'regel:paypal', titel: 'Einkauf' }), '', null)).toBe(false);
	});
});

describe('Kleinigkeiten für die Oberfläche', () => {
	test.each([
		['styr.example.org', 'https://styr.example.org'],
		[' https://styr.example.org/vorrat?x=1 ', 'https://styr.example.org'],
		['http://127.0.0.1:5286', 'http://127.0.0.1:5286'],
		['HTTPS://Styr.Example.org', 'https://styr.example.org']
	])('Adresse „%s“', (roh, glatt) => expect(adresse_glatt(roh)).toBe(glatt));
	test.each(['', '  ', 'zwei worte', 'ftp://styr.example.org', 'https://anna:geheim@styr.example.org', 'https://'])('keine Adresse: „%s“', (roh) => expect(adresse_glatt(roh)).toBeNull());

	test('eine Zahl allein meint die Einheit im Vorrat, bei Gewicht muss sie dabeistehen', () => {
		expect(menge_eingabe('6', 'Stück')).toBe('6 Stück');
		expect(menge_eingabe(' 2,5  kg ', 'Stück')).toBe('2,5 kg');
		expect(menge_eingabe('500', 'g')).toBeNull();
		expect(menge_eingabe('1', 'l')).toBeNull();
		expect(menge_eingabe('2', null)).toBeNull();
	});
	test('Mengen in Worten', () => {
		expect([menge_text(1, 'Dose'), menge_text(3, 'Dose'), menge_text(0.5, 'l'), menge_text(2, 'Stück'), menge_text(0.1 + 0.2, 'kg')]).toEqual(['1 Dose', '3 Dosen', '0,5 l', '2 Stück', '0,3 kg']);
		expect([sachen(1), sachen(5)]).toEqual(['1 Sache', '5 Sachen']);
	});
	test('Vorschläge beim Tippen: erst was so beginnt, Umlaute egal', () => {
		const namen = ['Hackfleisch', 'Käse', 'Käse, geschnitten', 'Kokosmilch', 'Milch', 'Öl'];
		expect(passende('kas', namen)).toEqual(['Käse', 'Käse, geschnitten']);
		expect(passende('milch', namen)).toEqual(['Milch', 'Kokosmilch']);
		expect(passende('käse ge', namen)).toEqual(['Käse, geschnitten']);
		expect(passende(' ', namen)).toEqual([]);
		expect(passende('k', namen, 2)).toHaveLength(2);
	});
});
