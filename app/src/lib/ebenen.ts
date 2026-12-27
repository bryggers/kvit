/**
 * Wie tief eine Seite liegt, danach richtet sich, wohin es schiebt (uebergang.ts): die
 * Bereiche oben, Beleg und Einstellungen darunter, das ganze Dokument noch tiefer.
 */
export const ort = (u: URL) => u.pathname;

export function ebene(pfad: string): number {
	if (/^\/dokument\/\d+\/seiten/.test(pfad)) return 3;
	if (/^\/(dokument\/|einstellungen)/.test(pfad)) return 2;
	return 1;
}

/** Auf breiten Schirmen steht die Liste neben dem Beleg, dort wechselt nur er. */
export const ohne_bewegung = (von: string, nach: string) => ebene(von) === 2 && ebene(nach) === 2 && matchMedia('(min-width: 1100px)').matches;
