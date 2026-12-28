/** Woher man kam: wohin „‹ …“ führt, welcher Bereich leuchtet, und dass die Adresse nirgends anders hinführt. */
import { describe, expect, test, vi } from 'vitest';
import { erlaubt } from '#lib/aktualisieren';
import { absender_href, absender_vom_beleg, beleg_href, BEREICHE, bereich_von, von_lesen, wurzel } from '#lib/woher';
import { eintragen } from '#lib/suchen';
import { adresse, eingegrenzt, filter_aus, nach_buchstaben, OHNE_FILTER, zeit_name } from '#lib/ablage';

vi.mock('$app/navigation', () => ({}));
vi.mock('#lib/netz', () => ({}));
vi.mock('#lib/still', () => ({}));

describe('woher', () => {
	test('nur, was es in Kvit gibt', () => {
		for (const gut of ['/neu', '/ablage', '/ablage?absender=3&zeit=2026', '/suche?q=zahn%202026', '/absender/filmkiste?von=/ausgaben', '/dokument/12?von=/suche?q=x']) expect(von_lesen(gut)).toBe(gut);
		for (const boese of [null, '', 'https://example.org', '//example.org', '/\\example.org', 'javascript:alert(1)', '/einstellungen', '/ablage/../einstellungen', '/ablagex', '/absender/', '/absender/a/b', '/absender/A?x', '/dokument/12/seiten', '/dokument/x', `/ablage?${'x'.repeat(2000)}`]) expect(von_lesen(boese), String(boese)).toBe('/neu');
	});
	test('der Bereich dazu, auch über mehrere Ebenen', () => {
		const suche = '/suche?q=mwst & co=1';
		const beleg = beleg_href(12, suche);
		const alles = absender_vom_beleg('filmkiste', 12, suche);
		expect([bereich_von(beleg), bereich_von(alles), bereich_von(beleg_href(13, alles))]).toEqual(['/suche', '/suche', '/suche']);
		expect(wurzel(beleg_href(13, alles))).toBe(suche);
		expect([bereich_von('/dokument/1'), bereich_von('/einstellungen'), bereich_von('/')]).toEqual(['/neu', null, null]);
	});
	test('von Beleg zu Absender zu Beleg wächst die Adresse nicht ohne Ende', () => {
		let von = '/ablage?absender=3&zeit=2026';
		let laengste = 0;
		for (let i = 0; i < 40; i++) {
			von = absender_vom_beleg('filmkiste', i, von);
			laengste = Math.max(laengste, beleg_href(i, von).length);
			expect(von_lesen(von)).toBe(von);
		}
		expect(laengste).toBeLessThan(400);
		expect(bereich_von(von)).toBe('/ablage');
	});
	test('ein einfaches Ziel steht lesbar da', () => {
		expect([beleg_href(5, '/neu'), absender_href('a-b', '/ausgaben')]).toEqual(['/dokument/5?von=/neu', '/absender/a-b?von=/ausgaben']);
	});
});

describe('Adresse und Auswahl', () => {
	test('hin und zurück bleibt der Filter derselbe', () => {
		for (const f of [OHNE_FILTER, { absender: 0, art: 'typ-0', zeit: '2026-03', thema: 7 }, { ...OHNE_FILTER, zeit: '2026' }]) expect(filter_aus(new URL(`https://x${adresse('/ablage', f)}`).searchParams)).toEqual(f);
		expect(adresse('/ablage', OHNE_FILTER)).toBe('/ablage');
		expect(adresse('/suche', { zeit: '2026' }, { q: 'a&b=c' })).toBe('/suche?q=a%26b%3Dc&zeit=2026');
		expect([zeit_name('2026'), zeit_name('2026-03')]).toEqual(['2026', 'März 2026']);
	});
	const w = (...n: string[]) => n.map((name, i) => ({ wert: String(i), name, zahl: 1 }));
	test('Umlaute stehen bei ihrem Buchstaben, Ziffern am Ende', () => {
		expect(nach_buchstaben(w('Ärzte', 'Zoo', '1&1', 'Amt', 'über uns')).map((g) => `${g.buchstabe}: ${g.liste.map((x) => x.name).join()}`)).toEqual(['A: Ärzte,Amt', 'U: über uns', 'Z: Zoo', '#: 1&1']);
	});
	test('gesucht wird mitten im Namen, was damit anfängt, steht oben', () => {
		expect(eingegrenzt(w('Grundschule', 'Musikschule Süd', 'Schule am Park'), 'schule').map((x) => x.name)).toEqual(['Schule am Park', 'Grundschule', 'Musikschule Süd']);
		expect(eingegrenzt(w('Musikschule Süd', 'Schule am Park'), 'sud schule').map((x) => x.name)).toEqual(['Musikschule Süd']);
	});
	test('zuletzt gesucht: jedes einmal, und der Weg dahin verschwindet', () => {
		expect(eintragen(eintragen(eintragen([], 'schorn'), 'Schornsteinfeger'), 'zahn')).toEqual(['zahn', 'Schornsteinfeger']);
		expect(eintragen(['zahn', 'auto'], 'auto')).toEqual(['auto', 'zahn']);
		expect(eintragen(['zahn'], ' x ')).toEqual(['zahn']);
		expect(eintragen(Array.from({ length: 9 }, (_, i) => `wort${i}`), 'neu')).toHaveLength(8);
	});
});

test('Papiere ohne Absender haben keine eigene Seite, aber einen Filter', () => {
	expect(absender_href('ohne-absender', '/ausgaben?jahr=2026')).toBe('/ablage?absender=0');
});

test('Herunterziehen lädt in jedem Bereich neu, nicht beim Anmelden', () => {
	for (const w of [...Object.keys(BEREICHE), '/absender/becker', '/dokument/7', '/dokument/7/seiten', '/einstellungen']) expect(erlaubt(w), w).toBe(true);
	for (const w of ['/anmelden', '/abgemeldet', '/']) expect(erlaubt(w), w).toBe(false);
});
