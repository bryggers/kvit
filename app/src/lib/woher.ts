/**
 * Woher man auf einen Beleg oder die Seite eines Absenders kam. Es steht in der
 * Adresse (`von`), denn daran hängen drei Dinge: wohin „‹ …“ führt, welcher
 * Bereich unten leuchtet und welche Liste am Mac daneben steht. Mit dabei ist,
 * was dort gerade eingegrenzt oder gesucht war. Rein, getestet.
 */
export const BEREICHE = { '/neu': 'Neu', '/offen': 'Offen', '/ablage': 'Ablage', '/ausgaben': 'Ausgaben', '/suche': 'Suche' } as const;
export type Bereich = keyof typeof BEREICHE;

const pfad_von = (href: string) => href.split('?')[0];
export const ist_bereich = (pfad: string): pfad is Bereich => Object.hasOwn(BEREICHE, pfad);
const ist_beleg = (pfad: string) => /^\/dokument\/\d{1,10}$/.test(pfad);
/** Die Seite eines Absenders: `/absender/<schlüssel>` (server/ausgaben.ts). */
export const absender_von = (href: string): string | null => pfad_von(href).match(/^\/absender\/([a-z0-9-]{1,80})$/)?.[1] ?? null;

/** Nur, was es in Kvit gibt: Die Adresse kann jeder ändern, und „‹ …“ soll nirgends anders hinführen. */
export function von_lesen(roh: string | null): string {
	if (!roh || roh.length > 1500) return '/neu';
	const pfad = pfad_von(roh);
	return ist_bereich(pfad) || ist_beleg(pfad) || absender_von(pfad) !== null ? roh : '/neu';
}

/** Wo man angefangen hat, auch über mehrere Ebenen: vom Beleg über den Absender bis zur Suche, samt dem Gesuchten. */
export function wurzel(href: string): string | null {
	let h = href;
	for (let i = 0; i < 6; i++) {
		const pfad = pfad_von(h);
		if (ist_bereich(pfad)) return h;
		if (!/^\/(?:dokument|absender)\//.test(pfad)) return null;
		h = new URLSearchParams(h.split('?')[1] ?? '').get('von') ?? '/neu';
	}
	return '/neu';
}
/** Zu welchem Bereich eine Seite gehört. */
export const bereich_von = (href: string): Bereich | null => (wurzel(href)?.split('?')[0] as Bereich | undefined) ?? null;

const als_wert = (von: string) => (von.includes('?') ? encodeURIComponent(von) : von);
export const beleg_href = (id: number, von: string) => `/dokument/${id}?von=${als_wert(von)}`;
/** So heißen in „Ausgaben“ alle Papiere ohne Absender. Eine eigene Seite haben sie nicht, aber einen Filter in der Ablage. */
export const OHNE_ABSENDER = 'ohne-absender';
export const absender_href = (schluessel: string, von: string) => (schluessel === OHNE_ABSENDER ? '/ablage?absender=0' : `/absender/${schluessel}?von=${als_wert(von)}`);
/** Vom Beleg zu allem von diesem Absender. Kam man selbst schon von so einer Seite, beginnt es wieder beim Bereich: Sonst wüchse die Adresse mit jedem Schritt. */
export const absender_vom_beleg = (schluessel: string, id: number, von: string) => absender_href(schluessel, beleg_href(id, wurzel(von) ?? '/neu'));
