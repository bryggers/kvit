/** Dokumente in den Papierkorb legen, mit „Rückgängig“ (server/papierkorb.ts). */
import { aktion } from './aktion';
import { hinweis_zeigen } from './hinweis.svelte';
import { nachladen } from './nachladen';

type Dokument = { id: number; name: string };

export async function papierkorb(l: Dokument[]): Promise<boolean> {
	const r = await aktion<{ auftrag: string; zahl: number }>('/ablage?/papierkorb', { ids: l.map((d) => d.id).join() });
	if (!r.ok) {
		hinweis_zeigen({ text: r.fehler });
		await nachladen();
		return false;
	}
	// Vor dem Nachladen: Die Bedenkzeit läuft schon.
	const { auftrag, zahl } = r.daten;
	hinweis_zeigen({ text: l.length === 1 ? `${l[0].name}: im Papierkorb.` : `${zahl === l.length ? zahl : `${zahl} von ${l.length}`} Dokumente im Papierkorb.`, rueckgaengig: () => zurueck(auftrag, zahl) }, 9000);
	await nachladen();
	return true;
}

async function zurueck(auftrag: string, von: number) {
	const r = await aktion<{ zahl: number }>('/ablage?/zurueckholen', { auftrag });
	// Vor dem Nachladen: Das dauert an einer trägen Leitung, und dann verdrängte die Meldung vielleicht schon eine neuere.
	if (!r.ok) hinweis_zeigen({ text: r.fehler });
	else if (r.daten.zahl === 0) hinweis_zeigen({ text: 'Dafür ist es zu spät. In Paperless liegt es noch im Papierkorb.' });
	else if (r.daten.zahl < von) hinweis_zeigen({ text: `${r.daten.zahl} von ${von} sind zurück. Die übrigen liegen in Paperless im Papierkorb.` }, 6000);
	else hinweis_zeigen({ text: 'Liegt wieder in der Ablage.' });
	await nachladen();
}
