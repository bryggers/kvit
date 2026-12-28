/**
 * Dokumente teilen: am iPhone über das Blatt des Systems, alle zusammen, also
 * in einer Mail an die Versicherung oder ans Steuerbüro. Wo der Browser das
 * nicht kann, lädt er sie herunter.
 */
import { hinweis_zeigen } from './hinweis.svelte';

/** Meist ein PDF. Hat Paperless keins, kommt das Original, etwa ein Foto; mit falscher Endung öffnet es drüben niemand. */
const ENDUNG: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
/** Mehr auf einmal hält kein Handy im Speicher. */
export const HOECHSTENS = 30;

export type Teilbar = { id: number; name: string; unter: string };
const dateiname = (d: Teilbar, art: string) => `${d.name} ${d.unter}`.replace(/[/\\:]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) + `.${ENDUNG[art] ?? 'pdf'}`;

/** Geladen, aber das Blatt des Systems ging nicht mehr auf. */
let bereit: { ids: string; dateien: File[] } | null = null;
let uhr: ReturnType<typeof setTimeout> | undefined;
const BEREIT_MS = 2 * 60_000;
function merken(neu: typeof bereit) {
	bereit = neu;
	clearTimeout(uhr);
	if (neu) uhr = setTimeout(() => (bereit = null), BEREIT_MS);
}

/** `true`, wenn sie hinausgingen. Bricht jemand im Blatt des Systems ab, bleibt die Auswahl stehen. */
export async function teilen(l: Teilbar[]): Promise<boolean> {
	if (l.length > HOECHSTENS) {
		hinweis_zeigen({ text: `Höchstens ${HOECHSTENS} auf einmal.` });
		return false;
	}
	const ids = l.map((d) => d.id).join();
	let dateien: File[] = [];
	try {
		// Vom Tipp eben sind sie noch da. Ohne ein `await` davor gilt der Tipp noch, und das Blatt geht auf.
		dateien =
			bereit?.ids === ids
				? bereit.dateien
				: await Promise.all(
						l.map(async (d) => {
							const r = await fetch(`/dokument/${d.id}/datei`);
							if (!r.ok) throw new Error(String(r.status));
							const b = await r.blob();
							return new File([b], dateiname(d, b.type), { type: b.type });
						})
					);
		if (navigator.canShare?.({ files: dateien })) await navigator.share({ files: dateien });
		else for (const d of dateien) laden(d);
		merken(null);
		return true;
	} catch (f) {
		const { name } = f as Error;
		// Das Laden dauerte, und so lange gilt ein Tipp in Safari nicht. Der nächste geht dann sofort.
		if (name === 'NotAllowedError' && dateien.length) {
			merken({ ids, dateien });
			hinweis_zeigen({ text: 'Geladen. Tippe noch einmal auf „Teilen“.' }, 6000);
		} else if (name !== 'AbortError') hinweis_zeigen({ text: 'Teilen ging nicht.' });
		return false;
	}
}

function laden(d: File) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(d);
	a.download = d.name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
