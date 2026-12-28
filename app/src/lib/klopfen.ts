/** Was Kvit beim Anklopfen über Styr sagt (lib/server/klopfen.ts, components/Klopft.svelte). Mit den anderen Apps spricht Kvit nicht. */
export type Partner = 'styr';
export const TEXTE: Record<Partner, { /** Was Styr hier darf. Einen Schlüssel bekommt es nicht: Kvit fragt, Styr antwortet. */ hier: string; /** Was der Schlüssel erlaubt, den Kvit dort bekommt. */ dort: string; danach: string }> = {
	styr: {
		hier: 'Nichts. Beträge und Dokumente bleiben in Kvit.',
		dort: 'Lebensmittel und Lagerorte sehen, Kassenbons einräumen, Gekauftes von der Einkaufsliste nehmen',
		danach: 'Die Verbindung mit Styr steht.'
	}
};

export function bonhinweis(ki: string | null) {
	if (!ki) return 'Kvit erkennt Zahlungsdaten in E-Rechnungen und GiroCodes. Für einzelne Artikel auf Kassenbons braucht Kvit eine KI.';
	const wer = ki === 'Eigener Server' ? 'dein KI-Server' : ki;
	return `Damit Kvit Kassenbons einräumen kann, bekommt ${wer} das Bonbild, den Titel und die Namen der Lebensmittel aus Styr.`;
}
