/**
 * Mitteilungen, die schon auf dem Gerät liegen, und die Zahl am Symbol.
 *
 * Ist etwas abgehakt, soll seine Mitteilung verschwinden. Auf dem Gerät,
 * auf dem man abhakt, geht das sofort. Auf allen anderen räumt die App auf,
 * sobald sie aufgeht oder der nächste Push kommt (service-worker.ts):
 * Einen unsichtbaren Push nur zum Aufräumen lässt iOS nicht zu.
 */

/** `dokument-123` → 123. Andere Marken (Probe, Stapel) gehören zu keinem Dokument. */
export const nummer_aus_marke = (marke: string) => Number(marke.match(/^dokument-(\d+)$/)?.[1]) || null;

/** Gilt sie noch? Der Stapel verweist auf „Neu“; ist dort nichts mehr, hat er sich erledigt. */
export function gilt_noch(marke: string, gilt: number[]): boolean {
	const id = nummer_aus_marke(marke);
	return id ? gilt.includes(id) : marke !== 'stapel' || gilt.length > 0;
}

export async function mitteilungen_aufraeumen(gilt: number[]): Promise<void> {
	try {
		const r = await navigator.serviceWorker?.getRegistration();
		if (!r?.getNotifications) return;
		for (const n of await r.getNotifications()) if (!gilt_noch(n.tag, gilt)) n.close();
	} catch {
		// Kein Service Worker, keine Mitteilungen: nichts aufzuräumen.
	}
}

export function zahl_am_symbol(n: number) {
	const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
	if (n > 0) nav.setAppBadge?.(n).catch(() => undefined);
	else nav.clearAppBadge?.().catch(() => undefined);
}
