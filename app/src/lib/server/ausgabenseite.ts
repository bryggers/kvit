/** Was die Ansicht „Ausgaben“ zeigt: ein Jahr, seine Monate, was regelmäßig abgeht und wohin das meiste ging. */
import { zeit_name, type Saeule } from '#lib/ablage';
import { geld, geld_rund, tag_kurz, tag_mit_monat } from '#lib/dokument';
import { tag_schluessel } from '#lib/zeit';
import { andere_waehrungen, bezahlt, hauptwaehrung, je_empfaenger, je_monat, regelmaessig, summe_von, zahlungen, zurueck_von } from './ausgaben';
import type { Person } from './dokumente';
import { sichtbare } from './register';

export type Ausgabenseite = {
	jahr: string;
	/** Alle Jahre, aus denen es etwas gibt, das jüngste zuerst. */
	jahre: string[];
	/** „2026-03“, wenn ein Monat gewählt ist. */
	monat: string | null;
	name: string;
	betrag: string;
	waehrung: string;
	zahl: number;
	/** Der Vergleich mit dem Jahr davor, im laufenden Jahr nur bis zum heutigen Tag. */
	vergleich: string | null;
	zurueck: string | null;
	dazu: string[];
	saeulen: Saeule[];
	regelmaessig: { schluessel: string; name: string; wann: string; betrag: string; anders: { text: string; teurer: boolean } | null }[];
	/** Alles Regelmäßige auf den Monat gerechnet. */
	im_monat: string | null;
	wohin: { schluessel: string; name: string; zahl: number; betrag: string; anteil: number }[];
};

const TAKT = { monatlich: 'monatlich', zweimonatlich: 'alle zwei Monate', vierteljährlich: 'alle drei Monate', halbjährlich: 'alle sechs Monate', jährlich: 'jährlich' } as const;
const monat_kurz = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', month: 'long' });

export async function ausgaben(p: Person, wunsch: string | null, monat: string | null, heute = tag_schluessel(new Date())): Promise<Ausgabenseite> {
	const { liste, s } = await sichtbare(p);
	const jede = zahlungen(liste, s);
	const waehrung = hauptwaehrung(jede);
	const alle = jede.filter((z) => z.waehrung === waehrung);
	const jahre = [...new Set(jede.map((z) => z.datum.slice(0, 4)))].sort().reverse();
	const dieses = heute.slice(0, 4);
	// Ein Datum in der Zukunft, etwa ein verlesenes 2062, soll nicht die Seite übernehmen. Und Anfang Januar gilt noch das alte Jahr.
	const jetzt = jahre.find((j) => j <= dieses) ?? jahre[0] ?? dieses;
	const jahr = wunsch && jahre.includes(wunsch) ? wunsch : jetzt;
	const im_jahr = alle.filter((z) => z.datum.startsWith(jahr));
	const zeit = monat && im_jahr.some((z) => z.datum.startsWith(`${jahr}-${monat}`)) ? `${jahr}-${monat}` : null;
	const l = zeit ? im_jahr.filter((z) => z.datum.startsWith(zeit)) : im_jahr;

	const davor = String(Number(jahr) - 1);
	// Im laufenden Jahr zählt vom vorigen nur, was bis zum selben Tag dalag.
	const bis = jahr === dieses ? `${davor}${heute.slice(4)}` : `${davor}-12-31`;
	const vorher = zeit ? [] : alle.filter((z) => z.datum.startsWith(davor) && z.datum <= bis);
	const wer = je_empfaenger(l);
	const laufend = jahr === jetzt && !zeit ? regelmaessig(alle, heute) : [];
	return {
		jahr,
		jahre,
		monat: zeit,
		name: zeit ? zeit_name(zeit) : jahr,
		betrag: geld(summe_von(l), waehrung),
		waehrung,
		zahl: bezahlt(l),
		vergleich: vorher.length > 5 ? `${davor} waren es ${jahr === dieses ? `bis zum ${tag_mit_monat(heute, heute)} ` : ''}${geld(summe_von(vorher), waehrung)}.` : null,
		zurueck: zurueck_von(l) ? geld(zurueck_von(l), waehrung) : null,
		dazu: andere_waehrungen(jede.filter((z) => z.datum.startsWith(zeit ?? jahr)), waehrung),
		saeulen: je_monat(im_jahr, jahr),
		regelmaessig: laufend.map((r) => ({
			schluessel: r.schluessel,
			name: r.name,
			wann: `${TAKT[r.takt]}${r.posten > 1 ? `, ${r.posten} Posten` : ''}, zuletzt ${tag_kurz(r.zuletzt, heute)}`,
			betrag: geld(r.betrag, r.waehrung),
			anders: r.anders ? { text: `seit ${monat_kurz.format(new Date(`${r.anders.seit}T12:00:00Z`))} ${geld(Math.abs(r.anders.um), r.waehrung)} ${r.anders.um > 0 ? 'teurer' : 'günstiger'}`, teurer: r.anders.um > 0 } : null
		})),
		im_monat: laufend.length > 1 ? geld_rund(laufend.reduce((x, r) => x + r.im_monat, 0), waehrung) : null,
		wohin: wer.map((w) => ({ schluessel: w.schluessel, name: w.name, zahl: w.zahl, betrag: geld(w.betrag, waehrung), anteil: w.betrag / wer[0].betrag }))
	};
}
