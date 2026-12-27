/**
 * Wann Banken überweisen, nach dem gemeinsamen Kalender im Euroraum (TARGET):
 * nicht am Wochenende, an Neujahr, Karfreitag, Ostermontag, am 1. Mai und am
 * 25. und 26. Dezember. Feiertage einzelner Länder zählen dort nicht.
 */
import { tage_dazu } from './lesen/text';

/** Ostersonntag als JJJJ-MM-TT, nach der gregorianischen Osterformel. */
export function ostersonntag(j: number): string {
	const ganz = Math.trunc;
	const [a, b, c] = [j % 19, ganz(j / 100), j % 100];
	const d = (19 * a + b - ganz(b / 4) - ganz((b - ganz((b + 8) / 25) + 1) / 3) + 15) % 30;
	const e = (32 + 2 * (b % 4) + 2 * ganz(c / 4) - d - (c % 4)) % 7;
	const f = d + e - 7 * ganz((a + 11 * d + 22 * e) / 451) + 114;
	return `${j}-${String(ganz(f / 31)).padStart(2, '0')}-${String((f % 31) + 1).padStart(2, '0')}`;
}

export const am_wochenende = (tag: string) => [0, 6].includes(new Date(`${tag}T12:00:00Z`).getUTCDay());

export function ist_bankarbeitstag(tag: string): boolean {
	if (am_wochenende(tag)) return false;
	if (['01-01', '05-01', '12-25', '12-26'].includes(tag.slice(5))) return false;
	const ostern = ostersonntag(Number(tag.slice(0, 4)));
	return tag !== tage_dazu(ostern, -2) && tag !== tage_dazu(ostern, 1);
}

/** Der letzte Tag vor `tag`, an dem die Banken noch überweisen. Was dann hinausgeht, ist am Tag darauf oder am nächsten Arbeitstag da. */
export function bankarbeitstag_davor(tag: string): string {
	let t = tage_dazu(tag, -1);
	while (!ist_bankarbeitstag(t)) t = tage_dazu(t, -1);
	return t;
}

/** Kommt nach `bankarbeitstag_davor(tag)` noch ein Feiertag, auch `tag` selbst? Ein Wochenende allein zählt nicht. */
export function feiertag_davor(tag: string): boolean {
	for (let t = tage_dazu(bankarbeitstag_davor(tag), 1); t <= tag; t = tage_dazu(t, 1)) if (!am_wochenende(t) && !ist_bankarbeitstag(t)) return true;
	return false;
}
