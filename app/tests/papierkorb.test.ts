/** Der Hinweis mit „Rückgängig“ (lib/papierkorb.ts): Die Bedenkzeit läuft ab der Antwort des Servers, nicht erst, wenn alles nachgeladen ist. */
import { beforeEach, expect, test, vi } from 'vitest';

let ablauf: string[];
let antwort: unknown;
let geladen: () => void;
type Zeigt = { text: string; rueckgaengig?: () => Promise<void> };
let hinweis: Zeigt;
vi.mock('#lib/aktion', () => ({ aktion: async (ziel: string, felder: object) => (ablauf.push(`${ziel.split('/').pop()} ${JSON.stringify(felder)}`), antwort) }));
vi.mock('#lib/nachladen', () => ({ nachladen: () => (ablauf.push('nachladen'), new Promise<void>((r) => (geladen = r))) }));
vi.mock('#lib/hinweis.svelte', () => ({ hinweis_zeigen: (h: Zeigt) => (ablauf.push('Hinweis'), (hinweis = h)) }));
beforeEach(() => (ablauf = []));
const atmen = () => new Promise((r) => setImmediate(r));

test('steht sofort da und nimmt genau diesen Auftrag zurück', async () => {
	const { papierkorb } = await import('#lib/papierkorb');
	antwort = { ok: true, daten: { auftrag: 'a-1', zahl: 1 } };
	const fertig = papierkorb([{ id: 1, name: 'Becker' }, { id: 2, name: 'Teehaus' }]);
	await atmen();
	expect(ablauf).toEqual(['papierkorb {"ids":"1,2"}', 'Hinweis', 'nachladen']);
	expect(hinweis.text).toBe('1 von 2 Dokumente im Papierkorb.');
	geladen();
	expect(await fertig).toBe(true);
	ablauf = [];
	antwort = { ok: true, daten: { zahl: 0 } };
	const zurueck = hinweis.rueckgaengig!();
	await atmen();
	geladen();
	await zurueck;
	expect(ablauf).toEqual(['zurueckholen {"auftrag":"a-1"}', 'Hinweis', 'nachladen']);
	expect(hinweis.text).toMatch(/zu spät/);
});

test('ging es nicht, sagt er, warum, und nimmt nichts zurück', async () => {
	const { papierkorb } = await import('#lib/papierkorb');
	antwort = { ok: false, fehler: 'Das ist noch offen.' };
	const fertig = papierkorb([{ id: 1, name: 'Becker' }]);
	await atmen();
	geladen();
	expect([await fertig, hinweis]).toEqual([false, { text: 'Das ist noch offen.' }]);
});
