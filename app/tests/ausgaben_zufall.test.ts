/**
 * Erfundene Haushalte, deren Ausgaben feststehen: Jeder Einkauf kommt mit
 * allem, was dazu an Papier ins Haus kommt, und die Summe muss stimmen.
 *
 * Zweifelhaftes steht nicht dabei. Was keine Nummer trägt, hat hier einen
 * Betrag für sich, und derselbe Laden erstattet nie zweimal dasselbe: Bei zwei
 * gleichen wüsste es auch ein Mensch nicht.
 */
import { expect, test } from 'vitest';
import { je_empfaenger, summe_von, zahlungen } from '#lib/server/ausgaben';
import type { Eintrag } from '#lib/server/register';

const LAEDEN = ['Kabelkiste', 'Gartentraum Versand', 'Stadtwerke Musterdorf', 'Klangwelle AB'];
const DIENSTE = [['PayPal', 'PayPal'], ['PayPal (Europe) S.à r.l. et Cie, S.C.A.', 'PayPal'], ['Klarna Bank AB', 'Klarna']];
const ABSENDER = [...LAEDEN, ...DIENSTE.map((d) => d[0])];
const ARTEN = ['Rechnung', 'Beleg', 'Mahnung'];
const s = { absender: new Map(ABSENDER.map((n, i) => [i + 1, n])), arten: new Map(ARTEN.map((n, i) => [i + 1, n])) };
const deutsch = (x: number) => x.toFixed(2).replace('.', ',');

type Blatt = { tag: number; wer: string; art: string; betrag: number; titel: string };
function haushalt(samen: number) {
	let a = samen * 7919 + 1;
	const zufall = () => (a = (a * 48271) % 2147483647) / 2147483647;
	const ganz = (von: number, bis: number) => von + Math.floor(zufall() * (bis - von + 1));
	const eins = <T>(l: T[]): T => l[ganz(0, l.length - 1)];
	const oft = (p: number) => zufall() < p;

	const blaetter: Blatt[] = [];
	const soll = new Map<string, number>();
	const erstattet = new Set<string>();
	for (let k = 0; k < ganz(4, 14); k++) {
		const laden = eins(LAEDEN);
		// Der erste schreibt immer eine Nummer darauf.
		const mit_nummer = laden === LAEDEN[0] || oft(0.6);
		// Fortlaufend, wie sie ein Laden vergibt.
		const nummer = eins([String(7700 + k), `2026-01-0${String(k).padStart(2, '0')}`, `R26/${500 + k}`]);
		const betrag = mit_nummer ? eins([40, 40, 45, 50, 19.99]) : 100 + 37 * k;
		const tag = ganz(30, 700);
		const mit = (was: string, immer = false) => (mit_nummer && (immer || oft(0.8)) ? eins([`${was} ${nummer}, Kunde 4711`, `Kundennr. 4711: ${was} ${nummer}`, `${was} ${nummer}`, `${was} (${nummer})`, `${laden}: ${was} RE-${nummer} (${deutsch(betrag)} €)`, `${was} ${deutsch(betrag)} EUR ${nummer}`]) : was);
		const legen = (tage: number, art: string, titel: string, wer = laden, wie_viel = betrag) => blaetter.push({ tag: tag + tage, wer, art, betrag: wie_viel, titel });
		const [dienst, kurz] = eins(DIENSTE);
		const ueber_dienst = (tage: number, was: string, wie_viel = betrag) => legen(tage, 'Beleg', `${kurz}: ${was}${laden}${oft(0.5) ? ` (${deutsch(wie_viel)} €)` : ''}`, dienst, wie_viel);

		let zahlt = betrag;
		const wie = !mit_nummer && oft(0.2) ? 'nur Dienst' : mit_nummer && oft(0.1) ? 'nur Mahnung' : 'Rechnung';
		if (wie === 'nur Dienst') ueber_dienst(0, '');
		if (wie === 'Rechnung') {
			legen(0, 'Rechnung', mit('Rechnung', true));
			// Die Kopie mit der Post trägt manchmal den Tag, an dem sie gedruckt ist. Dann aber dieselbe Nummer.
			if (oft(0.25)) mit_nummer && oft(0.3) ? legen(ganz(1, 3), 'Rechnung', mit('Rechnungskopie', true)) : legen(0, 'Rechnung', mit(eins(['Rechnung', 'Rechnungskopie'])));
			if (oft(0.2)) legen(ganz(-3, 3), 'Beleg', mit('Quittung'));
		}
		if (wie === 'nur Mahnung' || (wie === 'Rechnung' && oft(0.2))) {
			const erste = betrag + eins([0, 2.5, 5]);
			let wann = ganz(10, 60);
			legen(wann, 'Mahnung', mit('Mahnung', true), laden, (zahlt = erste));
			if (oft(0.4)) legen((wann = ganz(70, 150)), 'Mahnung', mit('2. Mahnung', true), laden, (zahlt = erste + 5));
			// Bezahlt wird dann, was in der letzten steht.
			if (wie === 'Rechnung' && oft(0.3)) ueber_dienst(wann + ganz(0, 14), 'Zahlung an ', zahlt);
		} else if (wie === 'Rechnung' && oft(0.3)) ueber_dienst(ganz(-15, 15), eins(['', 'Zahlung an ']));
		const zurueck = oft(0.6) ? betrag : 7 + k / 10;
		if (zahlt === betrag && wie !== 'nur Mahnung' && oft(0.3) && !erstattet.has(`${laden} ${zurueck}`)) {
			erstattet.add(`${laden} ${zurueck}`);
			const wann = ganz(8, 200);
			const [vom_laden, vom_dienst] = eins([[true, false], [false, true], [true, true]]);
			if (vom_laden) legen(wann, 'Rechnung', mit(eins(['Gutschrift', 'Storno'])), laden, oft(0.3) ? -zurueck : zurueck);
			if (vom_dienst) ueber_dienst(wann, 'Rückzahlung von ', zurueck);
			zahlt -= zurueck;
		}
		// Zu einem Kauf, dessen Rechnung nie jemand abgelegt hat.
		if (laden === LAEDEN[0] && oft(0.15)) legen(ganz(5, 200), 'Rechnung', `Gutschrift zu Rechnung ${9900 + k}`, laden, 3 + k / 10);
		soll.set(laden, (soll.get(laden) ?? 0) + Math.round(zahlt * 100));
	}
	const liste = blaetter
		.map((b, i): Eintrag => ({ id: i + 1, titel: b.titel, absender: ABSENDER.indexOf(b.wer) + 1, art: ARTEN.indexOf(b.art) + 1, datum: new Date(Date.UTC(2025, 0, b.tag)).toISOString().slice(0, 10), themen: [], besitzer: null, seiten: 1, geld: { betrag: b.betrag, waehrung: 'EUR' } }))
		// Was zuerst ins Haus kam, trägt nicht immer die kleinere Nummer.
		.map((e, _, l) => ({ ...e, id: ((e.id * 7) % 101) + l.length }))
		.sort((x, y) => y.datum.localeCompare(x.datum) || y.id - x.id);
	return { liste, soll };
}

test('in tausend Haushalten stimmt die Summe auf den Cent, bei jedem Laden', () => {
	const falsch: string[] = [];
	for (let i = 1; i <= 1000; i++) {
		const { liste, soll } = haushalt(i);
		const l = zahlungen(liste, s);
		const ist = new Map(je_empfaenger(l).map((r) => [r.name.replace(/ AB$/, ''), Math.round(r.betrag * 100)]));
		for (const [laden, cent] of soll) {
			const name = laden.replace(/ AB$/, '');
			if ((ist.get(name) ?? 0) === cent) continue;
			const blaetter = [...liste].reverse().filter((e) => e.titel.includes(name) || s.absender.get(e.absender!) === laden);
			falsch.push(`Haushalt ${i}, ${laden}: ${(ist.get(name) ?? 0) / 100} statt ${cent / 100}\n${blaetter.map((e) => `   ${e.datum} ${s.absender.get(e.absender!)!.slice(0, 10)} ${s.arten.get(e.art!)} ${e.geld!.betrag} „${e.titel}“${l.some((z) => z.id === e.id) ? ' zählt' : ''}`).join('\n')}`);
		}
		if (Math.round(summe_von(l) * 100) !== [...soll.values()].reduce((x, y) => x + y, 0)) falsch.push(`Haushalt ${i}: Summe`);
	}
	expect(falsch.length, falsch.slice(0, 3).join('\n')).toBe(0);
});
