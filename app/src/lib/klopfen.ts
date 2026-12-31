/** Was Kvit beim Anklopfen über Styr sagt (lib/server/klopfen.ts, components/Klopft.svelte). Mit den anderen Apps spricht Kvit nicht. */
export type Partner = 'styr';
export const TEXTE: Record<Partner, { /** Was Styr hier darf. Einen Schlüssel bekommt es nicht: Kvit fragt, Styr antwortet. */ hier: string; /** Was der Schlüssel erlaubt, den Kvit dort bekommt. */ dort: string; danach: string }> = {
	styr: {
		hier: 'Nichts. Beträge und Dokumente bleiben in Kvit.',
		dort: 'Lebensmittel und Lagerorte sehen, Kassenbons einräumen, Gekauftes von der Einkaufsliste nehmen',
		danach: 'Die Verbindung mit Styr steht.'
	}
};

export function bonhinweis(quelle: string) {
	if (quelle === 'Aus') return 'Die Bonerkennung ist ausgeschaltet.';
	if (quelle === 'Paperless') return 'Kvit liest die Artikel aus dem Text von Paperless. Die Bilder bleiben im Haus.';
	const wer = quelle === 'Eigener Server' ? 'dein KI-Server' : quelle;
	return `Kvit liest zuerst den Text von Paperless. Nur wenn das nicht reicht, bekommt ${wer} das Bonbild, den Titel und die Lebensmittelnamen aus Styr.`;
}
