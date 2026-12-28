/** Was Kvit beim Anklopfen über Styr sagt (lib/server/klopfen.ts, components/Klopft.svelte). Mit den anderen Apps spricht Kvit nicht. */
export type Partner = 'styr';
export const TEXTE: Record<Partner, { /** Was Styr hier darf. Einen Schlüssel bekommt es nicht: Kvit fragt, Styr antwortet. */ hier: string; /** Was der Schlüssel erlaubt, den Kvit dort bekommt. */ dort: string; /** Wohin dafür sonst noch etwas geht. */ claude: string; danach: string }> = {
	styr: {
		hier: 'Nichts. Beträge und Dokumente bleiben in Kvit.',
		dort: 'Lebensmittel und Lagerorte sehen, Kassenbons einräumen, Gekauftes von der Einkaufsliste nehmen',
		claude: 'Das Bild des Kassenbons, um die Artikel zu lesen',
		danach: 'Kassenbons räumst du ab jetzt mit einem Tipp in den Vorrat.'
	}
};
