/**
 * Wie tief eine Seite liegt, danach richtet sich, wohin es schiebt (uebergang.ts): die
 * Bereiche oben, darunter die Seite eines Absenders, dann Beleg und Einstellungen, das ganze
 * Dokument noch tiefer.
 */
export const ort = (u: URL) => u.pathname;

export function ebene(pfad: string): number {
	if (/^\/dokument\/\d+\/seiten/.test(pfad)) return 4;
	if (/^\/(dokument\/|einstellungen)/.test(pfad)) return 3;
	if (/^\/absender\//.test(pfad)) return 2;
	return 1;
}

/** Auf breiten Schirmen steht die Liste neben dem Beleg, dort wechselt nur er. */
export const ohne_bewegung = (von: string, nach: string) => ebene(von) === 3 && ebene(nach) === 3 && matchMedia('(min-width: 1100px)').matches;
