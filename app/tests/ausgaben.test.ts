/** Was auf Rechnungen und Belegen zusammenkommt: jede Zahlung einmal, beim Richtigen, und was regelmäßig abgeht. */
import { describe, expect, test } from 'vitest';
import { andere_waehrungen, empfaenger, empfaenger_im_titel, hauptwaehrung, je_empfaenger, je_jahr, je_monat, regelmaessig, schluessel, summe, summe_von, zahlungen, zurueck_von } from '#lib/server/ausgaben';
import type { Eintrag } from '#lib/server/register';

const ABSENDER = ['PayPal', 'Filmkiste GmbH', 'Gartentraum Versand', 'Stadtwerke Musterdorf', 'Marktplatz', 'Kabelkiste', 'Klangwelle', 'Klangwelle Studio', 'PayPal (Europe) S.à r.l. et Cie, S.C.A.', 'Klarna Bank AB', 'DB', 'Autohaus Becker', 'Buchhandlung Süd', 'Hotel am Dom', 'Nordlicht Studio', 'Dr. Schmidt'];
const ARTEN = ['Rechnung', 'Beleg', 'Angebot', 'Mahnung', 'Bescheid'];
const s = { absender: new Map(ABSENDER.map((n, i) => [i + 1, n])), arten: new Map(ARTEN.map((n, i) => [i + 1, n])) };
let nr = 0;
/** „2026-03-05 Filmkiste GmbH 12.99“ */
const papier = (datum: string, wer: string | null, betrag: number | null, titel = 'Rechnung', mehr: Partial<Eintrag> & { typ?: string; waehrung?: string } = {}): Eintrag => ({ id: ++nr, titel, absender: wer === null ? null : ABSENDER.indexOf(wer) + 1, art: ARTEN.indexOf(mehr.typ ?? (/PayPal|Klarna/.test(wer ?? '') ? 'Beleg' : 'Rechnung')) + 1, datum, themen: [], besitzer: null, seiten: 1, geld: betrag === null ? null : { betrag, waehrung: mehr.waehrung ?? 'EUR' }, ...(mehr.themen ? { themen: mehr.themen } : {}), ...(mehr.kopie ? { kopie: true } : {}) });
const juengste_zuerst = (l: Eintrag[]) => [...l].sort((a, b) => b.datum.localeCompare(a.datum) || b.id - a.id);
const z = (...l: Eintrag[]) => zahlungen(juengste_zuerst(l), s);
const kurz = (l: ReturnType<typeof z>) => l.map((x) => `${x.datum} ${x.wer.name} ${x.betrag}`);

describe('Wer das Geld bekam', () => {
	test('steht im Titel, in jeder Schreibweise', () => {
		for (const [titel, name] of [
			['PayPal: Filmkiste.com (11,11 €)', 'Filmkiste.com'],
			['PayPal: Gartentraum Handels GmbH & Co. KG', 'Gartentraum Handels'],
			['Beleg für Ihre Zahlung an Klangwelle AB', 'Klangwelle'],
			['Beleg für Ihre Zahlung an Klangwelle AB-99', 'Klangwelle'],
			['PayPal-Beleg: Zahlung 22,22 EUR an Teehaus Friesen (01.02.2026)', 'Teehaus Friesen'],
			['PayPal-Beleg: Zahlung an Bahnfahrt GmbH über 33,33 EUR (02.02.2026)', 'Bahnfahrt'],
			['PayPal-Beleg Zahlung an Klangwelle AB 2026-02-03', 'Klangwelle'],
			['PayPal-Beleg Filmkiste.com-Zahlung 11,11 EUR (2026-02-04)', 'Filmkiste.com'],
			['PayPal Beleg – Leselicht e.K., Lampe mit Klemme, 44,44 EUR', 'Leselicht'],
			['PayPal-Einkauf, zahlbar in 30 Tagen: Sportecke B.V. 55,55 €', 'Sportecke'],
			['PayPal-Zahlung nach 30 Tagen: Regenjacke24 66,66 EUR', 'Regenjacke24'],
			['PayPal-Rückzahlung: 77,77 EUR von Teehaus Friesen (2026-02-05)', 'Teehaus Friesen'],
			['PayPal Rückzahlung von Ben Beispiel über 88,88 EUR (2026-02-06)', 'Ben Beispiel'],
			['PayPal: An der Mühle GmbH (111,11 €)', 'An der Mühle'],
			['PayPal: Gut zu Fuß 1.111,11 €', 'Gut zu Fuß']
		]) expect(empfaenger_im_titel(titel, 'PayPal'), titel).toBe(name);
		for (const titel of ['Beleg für Ihre PayPalZahlung-9', 'PayPal: 11,11 €', 'PayPal-Beleg (2026-02-04)', 'PayPal']) expect(empfaenger_im_titel(titel, 'PayPal') ?? 'keiner', titel).toMatch(/^(keiner|PayPal)$/);
	});

	test('Rechtsform, Endung und Umlaut unterscheiden niemanden', () => {
		expect(['Becker GmbH & Co. KG', 'BECKER', 'becker.de', 'Bécker AG'].map(schluessel)).toEqual(['becker', 'becker', 'becker', 'becker']);
		expect([schluessel('GmbH'), schluessel('Straßen & Söhne e.K.'), schluessel('  ')]).toEqual(['gmbh', 'strassen-sohne', '']);
		expect(['Kabel EU S.à r.l.', 'Kabel EU SARL', 'Kabel EU S.C.A.', 'Kabel EU S.A.'].map(schluessel)).toEqual(['kabel-eu', 'kabel-eu', 'kabel-eu', 'kabel-eu']);
		// Ohne einen lateinischen Buchstaben: jeder für sich, und in der Adresse der App brauchbar.
		const [a, b] = ['Αθήνα Βιβλία', 'Книги Москва'].map(schluessel);
		expect(a).not.toBe(b);
		expect(a).toMatch(/^[a-z0-9-]{3,80}$/);
	});

	test('abgeschnittene Namen gehören zum ganzen, zwei echte Absender bleiben zwei', () => {
		const l = [papier('2026-01-01', 'PayPal', 5, 'PayPal: Gartentraum Versand'), papier('2026-01-02', 'PayPal', 5, 'Beleg für Ihre Zahlung an Gartentraum Versand Gm-2'), papier('2026-01-03', 'Gartentraum Versand', 5), papier('2026-01-04', 'Klangwelle', 5), papier('2026-01-05', 'Klangwelle Studio', 5), papier('2026-01-06', null, 5)];
		const wer = empfaenger(l, s);
		expect(l.map((e) => wer.get(e.id)?.name)).toEqual(['Gartentraum Versand', 'Gartentraum Versand', 'Gartentraum Versand', 'Klangwelle', 'Klangwelle Studio', undefined]);
		expect(new Set(l.slice(0, 3).map((e) => wer.get(e.id)!.schluessel)).size).toBe(1);
	});
});

test('ist nur der Name im Titel abgeschnitten, gehört er zum Absender in Paperless, außer es kommen zwei infrage', () => {
	const einer = [papier('2026-01-01', 'PayPal', 5, 'PayPal: Gartentraum Ver'), papier('2026-01-02', 'PayPal', 5, 'PayPal: Gartentraum Versa'), papier('2026-01-03', 'Gartentraum Versand', 5)];
	expect(new Set([...empfaenger(einer, s).values()].map((x) => `${x.schluessel} ${x.name}`))).toEqual(new Set(['gartentraum-versand Gartentraum Versand']));
	const zwei = [papier('2026-01-01', 'PayPal', 5, 'PayPal: Klangw'), papier('2026-01-04', 'Klangwelle', 5), papier('2026-01-05', 'Klangwelle Studio', 5)];
	expect([...empfaenger(zwei, s).values()].map((x) => x.name)).toEqual(['Klangw', 'Klangwelle', 'Klangwelle Studio']);
	// Oder sonst jemand so anfängt, den es nur in Titeln gibt: Dann sagt der kurze nicht, wer gemeint ist.
	const drei = [papier('2026-01-01', 'PayPal', 5, 'PayPal: Gartentraum'), papier('2026-01-02', 'PayPal', 5, 'PayPal: Gartentraum Gartenbau'), papier('2026-01-03', 'Gartentraum Versand', 5)];
	expect([...empfaenger(drei, s).values()].filter((x) => x.schluessel === 'gartentraum-versand')).toHaveLength(1);
	const nord = ['Gartentraum', 'Gartentraum Nord', 'Gartentraum Süd'].map((n) => papier('2026-01-01', 'PayPal', 50, `PayPal: ${n}`));
	expect(new Set([...empfaenger(nord, s).values()].map((x) => x.schluessel)).size).toBe(3);
	expect(summe_von(z(...nord))).toBe(150);
	// Gibt es in Paperless einen davon, sagt der kurze trotzdem nicht, dass er gemeint ist.
	const versand = [papier('2026-01-01', 'PayPal', 5, 'PayPal: Gartentraum'), papier('2026-01-02', 'PayPal', 5, 'PayPal: Gartentraum Zubehör'), papier('2026-01-03', 'Gartentraum Versand', 5)];
	expect(new Set([...empfaenger(versand, s).values()].map((x) => x.schluessel)).size).toBe(3);
	// Zum echten Absender gehören beide, aber dieselbe Zahlung sind sie deshalb nicht.
	expect(summe_von(z(papier('2026-01-01', 'Klangwelle', 9), ...['Klangwelle Nord', 'Klangwelle Süd'].map((n) => papier('2026-01-01', 'PayPal', 50, `PayPal: ${n}`))))).toBe(109);
});

describe('Jede Zahlung einmal', () => {
	test('nur Rechnungen und Belege mit Betrag', () => {
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 20), papier('2026-01-06', 'Kabelkiste', 900, 'Angebot', { typ: 'Angebot' }), papier('2026-01-07', 'Stadtwerke Musterdorf', 200, 'Bescheid', { typ: 'Bescheid' }), papier('2026-01-08', 'Kabelkiste', null)))).toEqual(['2026-01-05 Kabelkiste 20']);
	});

	test('der Beleg des Zahlungsdienstes und die Rechnung des Ladens sind dieselbe', () => {
		const paar = (tage: number, wohin: string, laden: string) => kurz(z(papier('2026-03-10', 'PayPal', 48.5, `PayPal: ${wohin}`), papier(`2026-03-${String(10 + tage).padStart(2, '0')}`, laden, 48.5)));
		// Gleicher Name: bis zu drei Wochen. Anderer Name: nur, wenn es fast derselbe Tag ist.
		expect(paar(18, 'Gartentraum GmbH', 'Gartentraum Versand')).toEqual(['2026-03-28 Gartentraum Versand 48.5']);
		expect(paar(2, 'Zentraler Einkauf 7', 'Kabelkiste')).toEqual(['2026-03-12 Kabelkiste 48.5']);
		for (const tage of [9, 4, -4]) expect(paar(tage, 'Zentraler Einkauf 7', 'Kabelkiste'), `${tage} Tage`).toHaveLength(2);
		// Mancher bezahlt erst, was schon eine Weile daliegt.
		expect(paar(-9, 'Gartentraum GmbH', 'Gartentraum Versand')).toEqual(['2026-03-01 Gartentraum Versand 48.5']);
		// Ob der Name derselbe ist, entscheidet sein Anfang, nicht irgendein Wort darin.
		for (const [wohin, laden, zahl] of [
			['Kabelkiste Versand', 'Gartentraum Versand', 2],
			['Buchhandlung Musterdorf', 'Stadtwerke Musterdorf', 2],
			['Autohaus Petersen', 'Autohaus Becker', 2],
			['Buchhandlung Nord', 'Buchhandlung Süd', 2],
			['Hotel am See', 'Hotel am Dom', 2],
			['Dr. Müller', 'Dr. Schmidt', 2],
			['Licht Versand', 'Nordlicht Studio', 2],
			['DB', 'DB', 1],
			['Gartentraum Handels GmbH & Co. KG', 'Gartentraum Versand', 1],
			['Kabelkiste24', 'Kabelkiste', 1],
			['Musikhaus Klangwelle', 'Klangwelle', 1],
			['Filmkiste.com', 'Filmkiste GmbH', 1]
		] as const) expect(paar(15, wohin, laden), `${wohin} / ${laden}`).toHaveLength(zahl);
		// Zwei Käufe über denselben Betrag und eine Rechnung: Einer bleibt übrig.
		expect(z(papier('2026-03-10', 'PayPal', 9, 'PayPal: Kabelkiste'), papier('2026-03-11', 'PayPal', 9, 'PayPal: Kabelkiste'), papier('2026-03-11', 'Kabelkiste', 9))).toHaveLength(2);
		// Eine Nummer ohne Namen ist beim Dienst die der Zahlung und widerspricht der auf der Rechnung nicht.
		expect(z(papier('2026-03-10', 'PayPal', 9, 'PayPal: Kabelkiste, 99887766'), papier('2026-03-11', 'Kabelkiste', 9, 'Rechnung 7702'))).toHaveLength(1);
	});

	test('auch wenn der Dienst mit vollem Namen dasteht, im Titel aber nur kurz', () => {
		for (const dienst of ['PayPal (Europe) S.à r.l. et Cie, S.C.A.', 'Klarna Bank AB']) for (const kurzer of [dienst, dienst.split(' ')[0]]) {
			expect(kurz(z(papier('2026-03-10', dienst, 48.5, `${kurzer}: Kabelkiste`), papier('2026-03-19', 'Kabelkiste', 48.5))), kurzer).toEqual(['2026-03-19 Kabelkiste 48.5']);
			expect(kurz(z(papier('2026-03-11', 'Kabelkiste', 48.5), papier('2026-04-20', dienst, 48.5, `${kurzer}: Rückzahlung von Kabelkiste`))), kurzer).toEqual(['2026-03-11 Kabelkiste 0']);
		}
	});

	test('heißt der Laden auf der Rechnung anders, entscheidet, ob die beiden auch sonst zusammengehören', () => {
		const monat = (i: number, tag: number) => new Date(Date.UTC(2025, i, tag, 12)).toISOString().slice(0, 10);
		const abo = (n: number, wer: string, tag: number, betrag: (i: number) => number, titel?: string) => Array.from({ length: n }, (_, i) => papier(monat(i, tag), wer, betrag(i), titel));
		// Zwei Abos zum selben Preis, die sich zweimal auf drei Tage nahekommen: Das sind zwei.
		const [musik, filme] = [abo(14, 'PayPal', 10, () => 9.99, 'PayPal: Klangwelle'), [...abo(12, 'Filmkiste GmbH', 20, () => 9.99), papier('2026-01-11', 'Filmkiste GmbH', 9.99), papier('2026-02-11', 'Filmkiste GmbH', 9.99)]];
		expect(z(...musik, ...filme)).toHaveLength(28);
		// Derselbe Laden unter zwei Namen: Es passt fast immer, auch wenn sich der Betrag ändert. Dann auch, wenn die Rechnung einmal zehn Tage später kommt.
		const betrag = (i: number) => 5 + i;
		const [belege, rechnungen] = [abo(6, 'PayPal', 10, betrag, 'PayPal: Zentraler Einkauf 7'), abo(6, 'Kabelkiste', 11, betrag)];
		expect(z(...belege, ...rechnungen)).toHaveLength(6);
		rechnungen[5] = papier(monat(5, 20), 'Kabelkiste', betrag(5));
		expect(z(...belege, ...rechnungen)).toHaveLength(6);
		// Nennt der Beleg eine andere Rechnung, ist er für die.
		expect(z(...belege.slice(0, 5), papier(monat(5, 10), 'PayPal', betrag(5), 'PayPal: Zentraler Einkauf 7, Rechnung 8877'), ...rechnungen.slice(0, 5), papier(monat(5, 11), 'Kabelkiste', betrag(5), 'Rechnung 7703'))).toHaveLength(7);
		// Steht auf einem von beiden kein Name, entscheidet allein der Tag, auch wenn es das nur einmal gab.
		expect(z(...musik.slice(0, 5), papier(monat(2, 12), null, 9.99))).toHaveLength(5);
		expect(z(...Array.from({ length: 5 }, (_, i) => papier(monat(i, 3), 'PayPal', 20 + i, `PayPal: ${20 + i},00 €`)), papier(monat(2, 4), 'Kabelkiste', 22), papier(monat(3, 25), 'Kabelkiste', 7), papier(monat(4, 25), 'Kabelkiste', 8), papier(monat(1, 25), 'Kabelkiste', 9))).toHaveLength(8);
		// Einmal ist noch kein Muster.
		expect(z(belege[0], belege[5], rechnungen[0], rechnungen[5])).toHaveLength(3);
	});

	test('erstatten zwei Läden zufällig dasselbe, geht beides ab, außer es war schon beim Kauf derselbe', () => {
		const klarna = papier('2026-01-09', 'Klarna Bank AB', 50, 'Klarna: Rückzahlung von Gartentraum Versand (50,00 €)');
		const beide = [papier('2025-12-27', 'Gartentraum Versand', 50, 'Rechnung 7702'), papier('2025-07-30', 'Kabelkiste', 50, 'Rechnung 503'), papier('2026-01-06', 'Kabelkiste', -50, 'Gutschrift 503'), klarna];
		expect([z(...beide), zurueck_von(z(...beide))]).toMatchObject([[{ betrag: 0 }, { betrag: 0 }], 100]);
		// Auf der Rechnung heißt der Laden anders als beim Dienst: Dann ist es eine Rückzahlung, und der andere Kauf dort bleibt.
		const markt = [papier('2026-01-05', 'PayPal', 60, 'PayPal: Marktplatz'), papier('2026-01-05', 'Kabelkiste', 60, 'Rechnung 7704'), papier('2026-01-20', 'PayPal', 60, 'PayPal: Rückzahlung von Marktplatz'), papier('2026-01-21', 'Kabelkiste', 60, 'Gutschrift 7704'), papier('2026-01-02', 'PayPal', 80, 'PayPal: Marktplatz')];
		expect([summe_von(z(...markt)), zurueck_von(z(...markt))]).toEqual([80, 60]);
		// Tragen beide dieselbe Nummer, ist es klar, auch wenn der Beleg über den Kauf oder der ganze Kauf nicht hier liegt.
		const anderer = papier('2026-01-01', 'PayPal', 80, 'PayPal: Marktplatz');
		const teil = [papier('2026-01-18', 'Kabelkiste', -30, 'Gutschrift 8801 zu Rechnung 7702'), papier('2026-01-29', 'PayPal', 30, 'PayPal: Rückzahlung von Marktplatz (Rechnung 7702)')];
		expect(summe_von(z(anderer, papier('2026-01-03', 'Kabelkiste', 100, 'Rechnung 7702'), ...teil))).toBe(150);
		expect(summe_von(z(anderer, ...teil))).toBe(80);
		// Die Nummer der Zahlung daneben ändert daran nichts, und für sich genommen ist sie keine Rechnungsnummer.
		const mit_code = papier('2026-01-29', 'PayPal', 30, 'PayPal: Rückzahlung von Marktplatz (Rechnung 7702, Transaktion 8JN123456789X1234)');
		expect(summe_von(z(anderer, teil[0], mit_code))).toBe(80);
		expect(z(papier('2026-01-03', 'Kabelkiste', 19.99, 'Rechnung 7702'), papier('2026-01-14', 'PayPal', 19.99, 'PayPal: Marktplatz 8JN123456789X7702'))).toHaveLength(2);
	});

	test('zwei gleiche Käufe kurz nacheinander, jeder mit seinem Beleg', () => {
		expect(z(papier('2026-11-13', 'Kabelkiste', 45, 'Rechnung 7702'), papier('2026-11-16', 'PayPal', 45, 'PayPal: Kabelkiste'), papier('2026-11-16', 'Kabelkiste', 45, 'Rechnung 7703'), papier('2026-11-19', 'PayPal', 45, 'PayPal: Kabelkiste'))).toHaveLength(2);
		// Erst dorthin, wo der Name stimmt, auch wenn ein anderer Beleg früher kam.
		expect(kurz(z(papier('2026-11-12', 'PayPal', 9, 'PayPal: Zentraler Einkauf 7'), papier('2026-11-13', 'PayPal', 9, 'PayPal: Kabelkiste'), papier('2026-11-14', 'Kabelkiste', 9)))).toEqual(['2026-11-14 Kabelkiste 9', '2026-11-12 Zentraler Einkauf 7 9']);
	});

	test('dieselbe Rechnung per Mail und mit der Post, und die Quittung dazu', () => {
		expect(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-01-05', 'Kabelkiste', 47))).toHaveLength(1);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-01-07', 'Kabelkiste', 47, 'Quittung', { typ: 'Beleg' }))).toMatchObject([{ datum: '2026-01-05' }]);
		// Die Quittung hat ihre eigene Nummer. Nennt sie eine andere Rechnung, gehört sie zu der.
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Rechnung 7702'), papier('2026-01-07', 'Kabelkiste', 47, 'Quittung 8801', { typ: 'Beleg' }))).toHaveLength(1);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Rechnung 7702'), papier('2026-01-07', 'Kabelkiste', 47, 'Quittung 8801 zu Rechnung 7703', { typ: 'Beleg' }))).toHaveLength(2);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Quittung 8801', { typ: 'Beleg' }), papier('2026-01-05', 'Kabelkiste', 47, 'Quittung 8802', { typ: 'Beleg' }))).toHaveLength(2);
		// Kvit kennt sie schon als Kopie, auch mit einem anderen Datum darauf.
		expect(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-01-09', 'Kabelkiste', 47, 'Rechnung', { kopie: true }))).toHaveLength(1);
		// Die Kopie trägt einen anderen Tag, aber dieselbe Nummer. Über Wochen genügt die nicht: Vielleicht ist es die eines Vertrags.
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Rechnung 7702'), papier('2026-01-06', 'Kabelkiste', 47, 'Rechnungskopie 7702'))).toHaveLength(1);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Rechnung 770'), papier('2026-01-06', 'Kabelkiste', 47, 'Rechnungskopie 770'))).toHaveLength(1);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Abschlag 7702'), papier('2026-02-05', 'Kabelkiste', 47, 'Abschlag 7702'))).toHaveLength(2);
		// Zwei Bestellungen am selben Tag, zwei Monatsrechnungen, zwei Läden: alles zweierlei.
		expect(z(papier('2026-01-05', 'Kabelkiste', 47, 'Bestellung 7702'), papier('2026-01-05', 'Kabelkiste', 47, 'Bestellung 7703'))).toHaveLength(2);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-02-05', 'Kabelkiste', 47))).toHaveLength(2);
		expect(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-01-05', 'Marktplatz', 47), papier('2026-01-05', null, 47), papier('2026-01-05', null, 47))).toHaveLength(4);
		expect(z(papier('2026-01-05', 'PayPal', 9, 'PayPal: Kabelkiste'), papier('2026-01-05', 'PayPal', 9, 'PayPal: Teehaus'))).toHaveLength(2);
	});

	test('Rechnungsnummern unterscheiden, wo auch immer sie stehen', () => {
		const paar = (a: string, b: string) => z(papier('2026-01-05', 'Kabelkiste', 40, a), papier('2026-01-05', 'Kabelkiste', 40, b)).length;
		for (const [a, b] of [['Rechnung (7702)', 'Rechnung (7703)'], ['Rechnung 2026-01-001', 'Rechnung 2026-01-002'], ['Rechnung 40,00 € 7702', 'Rechnung 40,00 € 7703'], ['Rechnung 7702 Kunde 4711', 'Rechnung 7703 Kunde 4711'], ['Rechnung 7702 zu Auftrag 98765', 'Rechnung 7703 zu Auftrag 98765'], ['Rechnung 7702, Bestellung 98765', '7703, Bestellung 98765'], ['Rechnung 702', 'Rechnung 7702'], ['Rechnung (701)', 'Rechnung (702)'], ['Rechnung Nr. 20260101', 'Rechnung Nr. 20260102']]) expect(paar(a, b), a).toBe(2);
		for (const [a, b] of [
			['Rechnung 7702', 'Kabelkiste: Rechnungskopie RE-7702 vom 05.01.2026 (40,00 €)'],
			['Rechnung 2026-7702', 'Rechnung 7702'],
			['Rechnung-7702', 'RE7702'],
			// Nie umbenannt: Dateinamen, die nur der Zeitpunkt unterscheidet.
			['30014711-ab_20260105143012', '30014711-ab_20260107080959'],
			['30014711-ab', '30014711-ab_20260107080959'],
			['Scan_20260105_1430', 'Kabelkiste: Rechnung 2026 Lampen'],
			['Scan_20260105_143012', 'Rechnung 7702'],
			['Scan 20260105-143012', 'Scan 20260107-080959'],
			['Rechnung 7702, Kunden-Nr.: 4711', 'KD-4711 Rechnung 7702'],
			['Rechnung, Vertragskonto 123456', 'Rechnung 7702'],
			['Rechnung, Kd.-Nr. 4711', 'Rechnung 7702'],
			['Rechnung, Kunden-Nr. #4711', 'Rechnung 7702'],
			// Rechnung und Bestellung zählen verschieden: Dann entscheiden Laden, Tag und Betrag.
			['Bestellung 55555', 'Rechnung 7702'],
			['Rechnung, Kundennummer K-4711', 'Rechnung 7702'],
			['Rechnung, Vertragsnummer: V12345', 'Rechnung 7702'],
			['Rechnung 7702', 'Rechnung'],
			// Nichts davon ist eine Nummer.
			['Rechnung Januar 2026', 'Rechnung 40 EUR vom 5.1.2026'],
			['Telefon 2048GB', 'Rechnung 7702'],
			['Schleifscheibe 125 mm', 'Rechnung 7702'],
			// Mit weichem Trennstrich aus der Texterkennung.
			['Rechnung 4711\u00ad123', 'Rechnung 4711-123'],
			['Kühlschrank XYZ36ABCD', 'Rechnung 7702']
		]) expect(paar(a, b), `${a} / ${b}`).toBe(1);
	});

	test('kommt eine Mahngebühr dazu, zählt der höhere Betrag, und nur der', () => {
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-02-20', 'Kabelkiste', 52, 'Mahnung', { typ: 'Mahnung' }), papier('2026-03-10', 'Kabelkiste', 57, '2. Mahnung', { typ: 'Mahnung' })))).toEqual(['2026-01-05 Kabelkiste 57']);
		// Zu viel höher, älter als die Rechnung oder zu spät: Das ist eine andere Sache.
		for (const m of [papier('2026-02-20', 'Kabelkiste', 90, 'Mahnung'), papier('2025-12-20', 'Kabelkiste', 47, 'Mahnung'), papier('2026-08-20', 'Kabelkiste', 47, 'Mahnung')]) expect(z(papier('2026-01-05', 'Kabelkiste', 47), m), m.datum).toHaveLength(2);
	});

	test('eine Mahnung gehört zur Rechnung mit derselben Nummer, auch wenn eine andere besser zum Betrag passt', () => {
		const l = [papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702'), papier('2026-01-20', 'Kabelkiste', 45, 'Rechnung 7703')];
		expect(kurz(z(...l, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 7702', { typ: 'Mahnung' })))).toEqual(['2026-01-20 Kabelkiste 45', '2026-01-05 Kabelkiste 45']);
		// Eine fremde Nummer gehört zu keiner von beiden.
		expect(summe_von(z(...l, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 7704', { typ: 'Mahnung' })))).toBe(130);
		// Die Kundennummer teilen sich alle: Dann entscheidet die andere, sonst der Betrag.
		const kunde = [papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702, Kunde 4711'), papier('2026-01-20', 'Kabelkiste', 45, 'Rechnung 7703, Kunde 4711')];
		expect(kurz(z(...kunde, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 7702, Kunde 4711')))).toEqual(['2026-01-20 Kabelkiste 45', '2026-01-05 Kabelkiste 45']);
		expect(kurz(z(...kunde, papier('2026-02-20', 'Kabelkiste', 47, 'Mahnung, Kundennummer: 4711')))).toEqual(['2026-01-20 Kabelkiste 47', '2026-01-05 Kabelkiste 40']);
		// Liegt die gemahnte nicht hier, ist es eine eigene Zahlung.
		expect(summe_von(z(kunde[0], papier('2026-02-20', 'Kabelkiste', 40, 'Mahnung 7703, Kunde 4711')))).toBe(80);
		// Mahnt eine beide zusammen an, ist das keine Gebühr.
		expect(summe_von(z(...l, papier('2026-02-20', 'Kabelkiste', 85, 'Mahnung 7702 und 7703')))).toBe(85);
	});

	test('bezahlt jemand über einen Dienst die Mahnung, ist das dieselbe Zahlung', () => {
		const l = [papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702'), papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 7702')];
		expect(kurz(z(...l, papier('2026-02-24', 'PayPal', 45, 'PayPal: Kabelkiste')))).toEqual(['2026-01-05 Kabelkiste 45']);
		// Auch wenn davor schon ein anderer Beleg auf dieselbe Rechnung gepasst hätte: Der rückt auf die andere.
		expect(kurz(z(...l, papier('2026-01-10', 'Kabelkiste', 40, 'Rechnung 7703'), papier('2026-01-12', 'PayPal', 40, 'PayPal: Kabelkiste'), papier('2026-02-24', 'PayPal', 45, 'PayPal: Kabelkiste')))).toEqual(['2026-01-10 Kabelkiste 40', '2026-01-05 Kabelkiste 45']);
		// Oder noch die Rechnung selbst: Dann hat es sich überschnitten.
		expect(kurz(z(...l, papier('2026-01-15', 'PayPal', 40, 'PayPal: Kabelkiste')))).toEqual(['2026-01-05 Kabelkiste 45']);
	});

	test('die Mahngebühr bleibt, wenn Rechnung und Quittung zusammenfallen', () => {
		for (const [a, b] of [['Beleg', 'Rechnung'], ['Rechnung', 'Beleg']]) expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 40, a, { typ: a }), papier('2026-01-05', 'Kabelkiste', 40, b, { typ: b }), papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung')))).toEqual(['2026-01-05 Kabelkiste 45']);
		// Trägt nur die Kopie die Nummer, gilt sie auch für die Rechnung.
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung'), papier('2026-01-05', 'Kabelkiste', 40, 'Kopie 7702'), papier('2026-02-20', 'Kabelkiste', 60, 'Mahnung 7703'), papier('2026-02-21', 'Kabelkiste', 45, 'Mahnung 7702')))).toEqual(['2026-02-20 Kabelkiste 60', '2026-01-05 Kabelkiste 45']);
	});

	test('kommen für eine Mahnung mehrere Rechnungen infrage, ist es die, zu der eine Gebühr passt', () => {
		// Dieselbe Nummer auf beiden: Von der höheren kann sie nicht sein.
		expect(summe_von(z(papier('2026-01-05', 'Kabelkiste', 100, 'Rechnung 7702'), papier('2026-01-06', 'Kabelkiste', 84, 'Teilrechnung 7702'), papier('2026-02-20', 'Kabelkiste', 89, 'Mahnung 7702')))).toBe(189);
		// Ohne Nummer die, zu der am wenigsten fehlt, auch wenn eine jüngere noch passte.
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 80), papier('2026-01-20', 'Kabelkiste', 62), papier('2026-02-20', 'Kabelkiste', 85, 'Mahnung')))).toEqual(['2026-01-20 Kabelkiste 62', '2026-01-05 Kabelkiste 85']);
		// Kommt am selben Tag schon die nächste Rechnung, ist keine von beiden die Kopie der anderen.
		expect(z(papier('2026-01-05', 'Kabelkiste', 40), papier('2026-02-05', 'Kabelkiste', 40, 'Mahnung'), papier('2026-02-05', 'Kabelkiste', 40))).toHaveLength(2);
	});

	test('zwei Papiere ohne Absender sind nicht vom selben', () => {
		expect(z(papier('2026-01-05', null, 47), papier('2026-02-20', null, 47, 'Mahnung'))).toHaveLength(2);
	});

	test('eine Mahnung wiederholt nur die Rechnung', () => {
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 47), papier('2026-02-20', 'Kabelkiste', 47, 'Mahnung', { typ: 'Mahnung' })))).toEqual(['2026-01-05 Kabelkiste 47']);
		// Liegt nur sie da, zählt sie.
		expect(z(papier('2026-02-20', 'Kabelkiste', 47, 'Zahlungserinnerung'))).toHaveLength(1);
	});

	test('eine Rückzahlung geht vom Kauf ab, auch wenn sie positiv dasteht', () => {
		const l = z(papier('2026-01-05', 'Kabelkiste', 80), papier('2026-02-01', 'Kabelkiste', 100), papier('2026-02-20', 'Kabelkiste', 80, 'Gutschrift'), papier('2026-03-01', 'Kabelkiste', -30, 'Storno'));
		expect(kurz(l)).toEqual(['2026-02-01 Kabelkiste 70', '2026-01-05 Kabelkiste 0']);
		expect([summe_von(l), zurueck_von(l)]).toEqual([70, 110]);
	});

	test('eine Gutschrift zu einer Rechnung, die nicht hier liegt, macht keine andere billiger', () => {
		const kauf = papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702');
		for (const titel of ['Gutschrift zu Rechnung 7703', 'Storno zur Rechnung RE-7703', 'Gutschrift 7702 zu Rechnung 7703', 'Gutschrift zu 7703', 'Gutschrift zu RE-7703', 'Gutschrift 8801 zu Rg. 7703', 'Gutschrift zu RE-Nr. 7703', 'Gutschrift zu Rechnung 7703, Beleg 7702']) expect(summe_von(z(kauf, papier('2026-02-20', 'Kabelkiste', 40, titel))), titel).toBe(40);
		// „Gutschrift 8801“ trägt ihre eigene Nummer, eine Bestellung hat eine andere als die Rechnung, und ohne eine zählt der Betrag.
		for (const titel of ['Gutschrift zu Rechnung 7702', 'Gutschrift 8801 zu Rechnung 7702', 'Gutschrift zu 7702 vom 1.2.2026', 'Gutschrift 8801', 'Erstattung für Ihre Bestellung 998', 'Gutschrift zu 100 %', 'Gutschrift zu 100,0 %', 'Gutschrift']) expect(summe_von(z(kauf, papier('2026-02-20', 'Kabelkiste', 40, titel))), titel).toBe(0);
	});

	test('nennt eine Mahnung oder Gutschrift die Rechnung, zählt weder ihre eigene Nummer noch eine zweite auf der Rechnung', () => {
		const kauf = papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702, Bestellung 55555');
		expect(kurz(z(kauf, papier('2026-02-20', 'Kabelkiste', 40, 'Gutschrift 8801 zu Rechnung 7702')))).toEqual(['2026-01-05 Kabelkiste 0']);
		expect(kurz(z(kauf, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 8801 zu Rechnung 7702')))).toEqual(['2026-01-05 Kabelkiste 45']);
		expect(summe_von(z(kauf, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung 7702 zu Rechnung 7703')))).toBe(85);
		// Trägt die Bestellung zufällig die Nummer einer anderen Rechnung, ist sie damit nicht gemeint.
		const zufall = papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702, Bestellung 7703');
		expect(summe_von(z(zufall, papier('2026-02-20', 'Kabelkiste', 40, 'Gutschrift 8801 zu Rechnung 7703')))).toBe(40);
		expect(summe_von(z(zufall, papier('2026-02-20', 'Kabelkiste', 45, 'Mahnung zu Rechnung 7703')))).toBe(85);
		expect(summe_von(z(zufall, papier('2026-02-20', 'Kabelkiste', 40, 'Gutschrift für Bestellung 7703')))).toBe(0);
	});

	test('zwei Gutschriften zu einer Rechnung gehen beide ab, auch am selben Tag über denselben Betrag', () => {
		const kauf = papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702');
		expect(summe_von(z(kauf, papier('2026-02-20', 'Kabelkiste', 10, 'Gutschrift 8801 zu Rechnung 7702'), papier('2026-02-20', 'Kabelkiste', 10, 'Gutschrift 8802 zu Rechnung 7702')))).toBe(20);
		expect(summe_von(z(kauf, papier('2026-02-20', 'Kabelkiste', 10, 'Gutschrift 8801 zu Rechnung 7702'), papier('2026-02-21', 'Kabelkiste', 10, 'Gutschrift 8801 zu Rechnung 7702')))).toBe(30);
	});

	test('eine kleine Erstattung nimmt der vollen den Platz nicht weg', () => {
		// Die kleine passt zu beiden Käufen, die volle nur zu einem.
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 40), papier('2026-01-20', 'Kabelkiste', 45), papier('2026-02-01', 'Kabelkiste', 10, 'Gutschrift'), papier('2026-02-20', 'Kabelkiste', 45, 'Gutschrift')))).toEqual(['2026-01-20 Kabelkiste 0', '2026-01-05 Kabelkiste 30']);
		expect(kurz(z(papier('2026-01-05', 'Kabelkiste', 40, 'Rechnung 7702'), papier('2026-01-20', 'Kabelkiste', 45, 'Rechnung 7703'), papier('2026-02-01', 'Kabelkiste', 10, 'Gutschrift zu 7702')))).toEqual(['2026-01-20 Kabelkiste 45', '2026-01-05 Kabelkiste 30']);
	});

	test('liegt der Kauf nicht hier, macht die Erstattung nichts anderes billiger', () => {
		const l = z(papier('2026-01-05', 'Kabelkiste', 80), papier('2026-02-01', 'Marktplatz', 748, 'Erstattung'));
		expect([summe_von(l), zurueck_von(l)]).toEqual([80, 0]);
		// Auch nicht beim selben Laden, wenn der Kauf kleiner war, zu lange her ist oder erst danach kam.
		for (const kauf of [papier('2026-01-05', 'Kabelkiste', 80), papier('2024-01-05', 'Kabelkiste', 900), papier('2026-03-05', 'Kabelkiste', 900)]) {
			const vorher = kauf.geld!.betrag;
			expect(kurz(z(kauf, papier('2026-02-01', 'Kabelkiste', 748, 'Erstattung'))), kauf.datum).toEqual([`${kauf.datum} Kabelkiste ${vorher}`]);
		}
	});

	test('eine zweite Währung wird nicht dazugezählt', () => {
		const l = z(papier('2026-01-05', 'Kabelkiste', 80), papier('2026-01-06', 'Kabelkiste', 20), papier('2026-01-07', 'Kabelkiste', 57.83, 'Jahresabo', { waehrung: 'USD' }));
		expect(hauptwaehrung(l)).toBe('EUR');
		expect(andere_waehrungen(l, 'EUR').map((x) => x.replace(/\s/g, ' '))).toEqual(['57,83 $']);
		expect(summe(juengste_zuerst([papier('2026-01-05', 'Kabelkiste', 80), papier('2025-01-06', 'Kabelkiste', 20.1), papier('2025-01-06', 'Kabelkiste', 5, 'x', { waehrung: 'USD' })]), s, null)).toMatchObject({ betrag: 100.1, zahl: 2, saeulen: [{ wert: '2025', betrag: 20.1 }, { wert: '2026', betrag: 80 }] });
	});

	test('hundertmal zehn Cent sind zehn Euro', () => {
		expect(summe_von(z(...Array.from({ length: 100 }, (_, i) => papier(`2026-01-${String((i % 28) + 1).padStart(2, '0')}`, 'Kabelkiste', 0.1, `Bestellung ${1000 + i}`))))).toBe(10);
	});

	test('was über Silvester zusammengehört, stimmt auch in einem Jahr für sich', () => {
		const l = juengste_zuerst([papier('2025-12-20', 'Kabelkiste', 120), papier('2026-01-08', 'Kabelkiste', 100, 'Gutschrift'), papier('2025-12-30', 'PayPal', 30, 'PayPal: Marktplatz'), papier('2026-01-02', 'Marktplatz', 30), papier('2025-11-01', 'Marktplatz', 5), papier('2026-05-01', 'Marktplatz', 6)]);
		expect([summe(l, s, '2025'), summe(l, s, '2026')].map((x) => [x?.betrag, x?.zahl])).toEqual([[25, 2], [36, 2]]);
		expect(summe(l, s, null)?.betrag).toBe(61);
	});
});

describe('Säulen und Rang', () => {
	const l = z(papier('2023-05-01', 'Kabelkiste', 10), papier('2026-02-03', 'Kabelkiste', 5), papier('2026-02-20', 'Filmkiste GmbH', 30), papier('2026-12-31', 'Kabelkiste', 7));
	test('zwölf Monate, auch die leeren', () => {
		const m = je_monat(l.filter((x) => x.datum.startsWith('2026')), '2026');
		expect(m.map((x) => x.betrag)).toEqual([0, 35, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7]);
		expect(m[1]).toMatchObject({ wert: '2026-02', kurz: 'Feb', name: 'Februar 2026', zahl: 2 });
	});
	test('Jahre ohne Lücke, höchstens zwölf', () => {
		expect(je_jahr(l).map((x) => `${x.wert} ${x.betrag}`)).toEqual(['2023 10', '2024 0', '2025 0', '2026 42']);
		expect(je_jahr(z(papier('1998-01-01', 'Kabelkiste', 1), papier('2026-01-01', 'Kabelkiste', 1))).map((x) => x.wert)).toEqual(Array.from({ length: 12 }, (_, i) => String(2015 + i)));
		expect(je_jahr([])).toEqual([]);
		// Ein verlesenes Jahr schiebt die anderen nicht aus dem Bild.
		expect(je_jahr(z(papier('2024-01-01', 'Kabelkiste', 1), papier('2062-01-01', 'Kabelkiste', 1))).map((x) => x.wert)).toContain('2024');
	});
	test('das meiste zuerst, und wer alles zurückbekam, steht nicht da', () => {
		expect(je_empfaenger(l).map((x) => `${x.name} ${x.betrag} ${x.zahl}`)).toEqual(['Filmkiste GmbH 30 1', 'Kabelkiste 22 3']);
		expect(je_empfaenger(z(papier('2026-01-05', 'Kabelkiste', 80), papier('2026-02-01', 'Kabelkiste', 80, 'Rückzahlung')))).toEqual([]);
	});
});

describe('Was regelmäßig abgeht', () => {
	const HEUTE = '2026-12-27';
	const monatlich = (wer: string, bis: string, n: number, betrag: (i: number) => number, ohne: number[] = [], titel = 'Rechnung') => {
		const [j, m, t] = bis.split('-').map(Number);
		return Array.from({ length: n }, (_, i) => i).filter((i) => !ohne.includes(i)).map((i) => papier(new Date(Date.UTC(j, m - 1 - i, t, 12)).toISOString().slice(0, 10), wer, betrag(i), titel));
	};
	const lauf = (...l: Eintrag[]) => regelmaessig(z(...l), HEUTE).map(({ name, takt, betrag, posten, anders }) => ({ name, takt, betrag, posten, ...(anders ? { anders } : {}) }));

	test('monatlich, auch wenn eins fehlt, und seit wann es teurer ist', () => {
		expect(lauf(...monatlich('PayPal', '2026-12-10', 14, (i) => (i < 3 ? 13.99 : 12.99), [6], 'PayPal: Filmkiste'))).toEqual([{ name: 'Filmkiste', takt: 'monatlich', betrag: 13.99, posten: 1, anders: { um: 1, seit: '2026-10-10' } }]);
	});
	test('zu selten oder zu lange her steht nicht da', () => {
		expect(lauf(...monatlich('Kabelkiste', '2026-12-10', 3, () => 10))).toEqual([]);
		// Ein altes Monatsabo sieht auch nicht aus wie zwölf Jahresverträge.
		expect(lauf(...monatlich('Kabelkiste', '2026-03-16', 46, () => 7.5))).toEqual([]);
	});
	test('was erst noch kommt, vielleicht weil das Jahr verlesen ist, läuft nicht', () => {
		expect(lauf(...monatlich('Kabelkiste', '2062-12-10', 4, () => 10))).toEqual([]);
		expect(lauf(...monatlich('Kabelkiste', '2027-02-10', 9, () => 10))).toEqual([{ name: 'Kabelkiste', takt: 'monatlich', betrag: 10, posten: 1 }]);
	});
	test('zwei Abos beim selben Anbieter stehen zusammen da', () => {
		expect(lauf(...monatlich('Klangwelle', '2026-12-01', 12, () => 10.99), ...monatlich('Klangwelle', '2026-12-21', 12, () => 10.99))).toEqual([{ name: 'Klangwelle', takt: 'monatlich', betrag: 21.98, posten: 2 }]);
	});
	test('jährlich und alle drei Monate', () => {
		const jahre = [2023, 2024, 2025, 2026].map((j, i) => papier(`${j}-11-1${i}`, 'Stadtwerke Musterdorf', [338, 338, 371, 398][i]));
		const quartale = ['2026-12-20', '2026-09-21', '2026-06-20', '2026-03-20'].map((t) => papier(t, 'Gartentraum Versand', 94.7));
		// Erst der Takt, dann der Betrag: So stehen die Zahlen untereinander in einer Reihe.
		const abos = [...monatlich('Klangwelle', '2026-12-01', 12, () => 10.99), ...monatlich('Filmkiste GmbH', '2026-12-02', 12, () => 13.99)];
		expect(lauf(...jahre, ...quartale, ...abos)).toEqual([
			{ name: 'Filmkiste GmbH', takt: 'monatlich', betrag: 13.99, posten: 1 },
			{ name: 'Klangwelle', takt: 'monatlich', betrag: 10.99, posten: 1 },
			{ name: 'Gartentraum Versand', takt: 'vierteljährlich', betrag: 94.7, posten: 1 },
			{ name: 'Stadtwerke Musterdorf', takt: 'jährlich', betrag: 398, posten: 1 }
		]);
	});
	test('alle zwei und alle sechs Monate heißen auch so, und alle zwei Jahre ist kein Takt', () => {
		const alle = (monate: number, n: number, wer: string, betrag: number) => Array.from({ length: n }, (_, i) => papier(new Date(Date.UTC(2026, 11 - i * monate, 5, 12)).toISOString().slice(0, 10), wer, betrag));
		expect(lauf(...alle(6, 5, 'Stadtwerke Musterdorf', 312.4), ...alle(2, 7, 'Klangwelle', 21))).toEqual([
			{ name: 'Klangwelle', takt: 'zweimonatlich', betrag: 21, posten: 1 },
			{ name: 'Stadtwerke Musterdorf', takt: 'halbjährlich', betrag: 312.4, posten: 1 }
		]);
		expect(regelmaessig(z(...alle(6, 5, 'Stadtwerke Musterdorf', 312.4)), HEUTE)[0].im_monat).toBeCloseTo(52.07, 1);
		expect(lauf(...alle(24, 5, 'Stadtwerke Musterdorf', 90))).toEqual([]);
	});
	test('wo man alles Mögliche kauft, ist ein Zufall kein Abo', () => {
		let a = 7;
		const wuerfel = () => (a = (a * 48271) % 2147483647) / 2147483647;
		expect(lauf(...Array.from({ length: 160 }, () => papier(new Date(Date.UTC(2024, 0, 1 + Math.floor(wuerfel() * 1080), 12)).toISOString().slice(0, 10), 'Marktplatz', Math.round(500 + wuerfel() * 9000) / 100)))).toEqual([]);
	});
	test('lange Wörter und Ziffernreihen im Titel auch nicht', () => {
		const lang = ['Kraftfahrzeughaftpflichtversicherungsbeitragsrechnung', 'Donaudampfschifffahrtsgesellschaft-Fahrkarte'.repeat(20), '1234567890'.repeat(60), `${'a-'.repeat(300)}1`, '('.repeat(500), 'zahlung '.repeat(200)];
		const beginn = process.cpuUsage().user;
		z(...lang.flatMap((t) => [papier('2026-01-05', 'Kabelkiste', 40, t), papier('2026-01-05', 'Kabelkiste', 40, `${t}x`), papier('2026-01-06', 'PayPal', 40, `PayPal: ${t}`)]));
		expect((process.cpuUsage().user - beginn) / 1e6).toBeLessThan(2);
	});
	test('dreitausend Einkäufe im selben Laden halten den Server nicht auf', () => {
		const viele = Array.from({ length: 3000 }, (_, i) => papier(new Date(Date.UTC(2010, 0, 1 + i * 2, 12)).toISOString().slice(0, 10), 'Marktplatz', 1 + ((i * 7919) % 9000) / 100));
		const beginn = process.cpuUsage().user;
		expect(lauf(...viele)).toEqual([]);
		// Rechenzeit, nicht Uhrzeit: Neben anderem läuft es nur langsamer. Mit einer Datumsrechnung je Vergleich waren es über zehn Sekunden, jetzt eine.
		expect((process.cpuUsage().user - beginn) / 1e6).toBeLessThan(5);
	});
	test('schwankt der Betrag jedes Mal, ist das keine Preiserhöhung', () => {
		const [strom] = lauf(...monatlich('Stadtwerke Musterdorf', '2026-12-15', 12, (i) => 80 + ((i * 7) % 11)));
		expect(strom).toMatchObject({ takt: 'monatlich', posten: 1 });
		expect(strom).not.toHaveProperty('anders');
	});
});
