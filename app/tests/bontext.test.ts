import { expect, test } from 'vitest';
import { bon_aus_text } from '#lib/server/lesen/bontext';

const lesen = (posten: string, summe = '2,00', kopf = 'Testmarkt\nKassenbon 31.12.26 18:25\nBon-Nr 1234') =>
	bon_aus_text([kopf, posten, 'SUMME EUR ' + summe, 'Bar 10,00', 'Rückgeld 8,00', 'MwSt 7% 0,13'].join('\n'), ['Milch', 'Reis']);

test('liest Packungen, Datum, Uhrzeit und Händler, lässt Wechselgeld und Steuer weg', () => {
	const bon = lesen('MILCH 1L 2 Stk 2,00 B');
	expect(bon).toMatchObject({ laden: 'Testmarkt', tag: '2026-12-31', uhrzeit: '18:25', summe: 2, stimmt: true, waehrung: 'EUR' });
	expect(bon?.posten).toMatchObject([{ text: 'MILCH 1L', vorschlag: 'Milch', anzahl: 2, preis: 2, packung: { menge: 1, einheit: 'l' } }]);
});

test.each(['2 x 1,00\nMilch 2,00', 'Milch 2,00 B\n2 x 1,00', 'Milch 2 x 1,00 2,00', '2 x Milch 2,00', 'Milch 2 Stk\n2,00 EUR'])('liest Stückzahlen bei %s', (zeile) => {
	expect(lesen(zeile)?.posten).toMatchObject([{ text: 'Milch', anzahl: 2, preis: 2 }]);
});

test('eine Mengenzeile zwischen zwei Artikeln gehört zum passenden Gesamtpreis', () => {
	expect(lesen('Reis 1,49 A\n3 Stk x 0,69\nMilch 2,07 B', '3,56')?.posten).toMatchObject([{ text: 'Reis', anzahl: 1 }, { text: 'Milch', anzahl: 3 }]);
});

test('wiegt lose Ware, prüft den Kilopreis und zählt Pfand und Rabatte nur für die Summe', () => {
	const bon = lesen('Äpfel 1,50 A\n0,750 kg x 2,00 EUR/kg\nPFAND 0,25 B\nCoupon 0,10-\nLeergut -0,25', '1,40');
	expect(bon?.posten).toMatchObject([{ text: 'Äpfel', gewicht: 0.75, anzahl: 1, preis: 1.5 }]);
});

test('doppelte Zeilen und Storno werden wie beim Bonbild verrechnet', () => {
	expect(lesen('Milch 1,00 B\nMilch 1,00 B\nSTORNO Milch -1,00\nReis 1,00')?.posten).toMatchObject([{ text: 'Milch', anzahl: 1 }, { text: 'Reis', anzahl: 1 }]);
});

test('lässt unbekannte Kürzel unverändert, auch bei einer ähnlichen Bezeichnung in Styr', () => {
	expect(lesen('H-MILCH 3,5% 2,00')?.posten[0]).toMatchObject({ text: 'H-MILCH 3,5%', vorschlag: null });
});

test('trennt Packungsgröße und Kaufmenge, Euro hinter der Summe reicht', () => {
	const bon = bon_aus_text('Markt\nKASSENBON\nReis 500 g 1,99 A\nZu zahlen: 1,99 €\nGirocard 1,99', ['Reis']);
	expect(bon?.posten).toMatchObject([{ anzahl: 1, packung: { menge: 500, einheit: 'g' }, vorschlag: 'Reis' }]);
	expect(bon?.waehrung).toBe('EUR');
});

test.each(['Milch 1,99', 'Milch 0 Stk 2,00', 'Milch 2 x 1,99 2,00', 'Milch 2,00\nRabatt -0,25', 'Karte 2,00', 'Milch 2,00\n3 x 0,99', 'Milch 2,00\nSUMME EUR 2,00\nReis 1,00', 'Milch 2,00\nStorno unbekannt -0,25\nPfand 0,25'])('verwirft zweifelhafte Zeilen oder Summen bei %s', (zeile) => {
	expect(lesen(zeile)).toBeNull();
});

test('erfindet ohne Endsumme keinen vollständigen Bon', () => {
	expect(bon_aus_text('Markt\nKassenbon\nMilch 2,00\nZwischensumme 2,00\nBar 2,00', [])).toBeNull();
});

test('ein Festpreis auf der ersten Zeile der Ware ist kein Ladenname', () => {
	expect(bon_aus_text('Milch 2,00\nSUMME EUR 2,00\nBon-Nr 4321', [])?.laden).toBeNull();
});

test.each(['Milch 0,00- 2,00', 'Milch 0 x 1,00 2,00', 'Milch 1,00 A\n2 x 0,50\nReis 1,00 B', 'Milch 2,00\nReis 1,?9', 'Milch 2,00\n3 Stk', 'Milch 2,00\n2 x O,99', 'Milch 2,00\nPfand -0,25-', 'Milch 1,20\nZahlung 0,80'])('keine Buchung bei mehrdeutiger oder beschädigter Zeile %s', (s) => {
	expect(lesen(s)).toBeNull();
});

test('eine Umsatzsteuerzeile nach dem Gesamtbetrag wird nicht als weitere Ware gelesen', () => {
	expect(bon_aus_text('Supermarkt\nMilch 2,00 A\nSUMME EUR 2,00\n7% MwSt 0,13\nBar 2,00', [])?.posten).toHaveLength(1);
});

test('verwechselt ein Gebinde aus sechs Flaschen nicht mit sechs gekauften Gebinden', () => {
	expect(lesen('Wasser 6 x 1,5 l 2,00 A')?.posten).toMatchObject([{ anzahl: 1, packung: { menge: 9, einheit: 'l' } }]);
});

test('erkennt die Menge auch vor dem Produkt mit Einzel- und Gesamtpreis', () => {
	expect(lesen('2 x 1,00 Milch 2,00 B')?.posten).toMatchObject([{ text: 'Milch', anzahl: 2 }]);
});

test('Steuerkennzeichen und Währung dürfen direkt hinter dem Betrag stehen', () => {
	expect(lesen('Milch 2,00€ B')?.posten).toMatchObject([{ text: 'Milch', anzahl: 1 }]);
});

test.each(['Milch 0ml 2,00', 'Reis 999999g 2,00', 'Milch 500 Stk 1,00\nMilch 500 Stk 1,00', '2 x O,99\nMilch 2,00', 'Milch 2,00\nZucker 1,?9 A'])('verwirft unleserliche Preise und unmögliche Mengen bei %s', (s) => {
	expect(lesen(s)).toBeNull();
});

test('eine weitere Artikelzeile nach der vermeintlichen Endsumme lässt den Bon offen', () => {
	expect(bon_aus_text('Markt\nKassenbon\nMilch 2,00\nSumme EUR 2,00\nReis 1,20\nBar 3,20', [])).toBeNull();
});

test('liest eine Mengenzeile mit Einzelpreis-Kürzel', () => {
	expect(lesen('Milch 2,00 A\n2 BE X 1,00 EP')?.posten).toMatchObject([{ text: 'Milch', anzahl: 2 }]);
});

test('erkennt einen getrennt gedruckten Preis nicht als zweiten Artikel ohne Namen', () => {
	expect(lesen('Milch 1,00 A\n1,00 B')).toBeNull();
});
