import { fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { VAPID_PUBLIC_KEY } from '$app/env/public';
import { VERSION } from '#lib/fassung';
import type { Partner } from '#lib/klopfen';
import { anmeldung_konfig } from '#lib/server/anmeldung_konfig';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung } from '#lib/server/db/schema';
import { kein_superuser, vorname, type Person } from '#lib/server/dokumente';
import { darf_einrichten, darf_jetzt, superuser_merken, verbinden } from '#lib/server/einrichten';
import { EingabeFehler } from '#lib/server/fehler';
import { ha_aendern, ha_einstellung } from '#lib/server/homeassistant';
import { ki_stoerung } from '#lib/server/lesen/ki';
import { paperless_stand } from '#lib/server/metriken';
import { push_bereit } from '#lib/server/push';
import { ablehnen, erlauben, ist_partner, klopfen, zuruecknehmen, type Lage } from '#lib/server/klopfen';
import { styr_stand, styr_trennen, styr_verbinden, verhalten_setzen } from '#lib/server/styr';
import { paperless_zugang } from '#lib/server/zugang';
import { zeitpunkt } from '#lib/zeit';

export const load: PageServerLoad = async ({ locals }) => {
	const b = locals.benutzer!;
	const [geraete, alle] = await Promise.all([
		db.select().from(pushAnmeldung).where(eq(pushAnmeldung.benutzerId, b.id)).orderBy(pushAnmeldung.angelegtAm),
		db.select({ id: benutzer.id, anzeigename: benutzer.anzeigename, umfang: benutzer.umfang }).from(benutzer).orderBy(benutzer.angelegtAm)
	]);
	const stand = paperless_stand();
	const darf = await darf_einrichten(b);
	const z = darf ? await paperless_zugang() : null;
	const styr = await styr_stand();
	return {
		push_bereit: push_bereit(),
		push_schluessel: VAPID_PUBLIC_KEY ?? null,
		umfang: b.umfang as 'alles' | 'offen',
		geraete: geraete.map((g) => ({
			id: g.id,
			endpunkt: g.endpunkt,
			name: g.geraetename ?? 'Gerät',
			ruhe: g.ruheVon !== null && g.ruheBis !== null ? { von: g.ruheVon, bis: g.ruheBis } : null,
			angelegt: g.angelegtAm.toISOString(),
			zuletzt: g.zuletztBenutztAm?.toISOString() ?? null,
			fehler: g.letzterFehler
		})),
		/** Die anderen im Haushalt: Sie erfahren, was man abhakt. */
		andere: alle.filter((x) => x.id !== b.id).map(vorname),
		paperless: stand.abgewiesen ? 'Token gilt nicht mehr' : stand.fehler ? 'antwortet nicht' : stand.am ? `verbunden, ${zeitpunkt(stand.am)}` : 'noch nicht gefragt',
		paperless_fehler: stand.fehler !== null,
		/** Warum die KI zuletzt nichts gelesen hat. */
		ki_stoerung: ki_stoerung.grund,
		/** Im Schreibmodus können Freigaben für private Belege fehlen. */
		kein_superuser: kein_superuser(),
		/** Nur für den, der es ändern darf, und ohne den Token. */
		zugang: z && { url: z.url, link: z.link },
		/** Für alle, `null`: nicht verbunden. */
		styr: styr && (styr.fehler ? 'gestört' : 'verbunden'),
		/** Auch nur für den, der es ändern darf, und ohne den Schlüssel. */
		homeassistant: darf ? await ha_einstellung() : null,
		styr_zugang: darf ? { stand: styr } : null,
		anbieter: anmeldung_konfig().oidc?.name ?? 'Paperless',
		version: VERSION
	};
};

/** Was nicht ging, steht als Satz im Blatt. */
async function als_antwort<T extends object>(tun: () => Promise<T | void>) {
	try {
		return (await tun()) ?? {};
	} catch (e) {
		if (e instanceof EingabeFehler) return fail(e.status, { fehler: e.message });
		throw e;
	}
}
async function darf_sein(p: Person, darf = darf_einrichten) {
	if (!(await darf(p))) throw new EingabeFehler('Das kann nur, wer in Paperless Superuser ist.', 403);
}

/** Anklopfen statt Schlüssel kopieren (lib/server/klopfen.ts), nur für die, die Verbindungen auch sonst ändern dürfen. */
const am_klopfen = (tun: (d: { app: Partner; nr: number; url: string }, ich: Person) => Promise<Lage | void>) => async ({ request, locals }: RequestEvent) => {
	const f = await request.formData();
	return als_antwort(async () => {
		await darf_sein(locals.benutzer!);
		const app = f.get('app');
		if (!ist_partner(app)) throw new EingabeFehler('Diese App kennt Kvit nicht.');
		return tun({ app, nr: Number(f.get('nr')), url: String(f.get('url') ?? '') }, locals.benutzer!);
	});
};

export const actions: Actions = {
	homeassistant: async ({ request, locals, setHeaders }) => {
		setHeaders({ 'cache-control': 'no-store' });
		const f = await request.formData();
		const was = f.get('was');
		if (was !== 'anlegen' && was !== 'trennen' && was !== 'betraege') return fail(400, { fehler: 'Diese Einstellung gibt es nicht.' });
		return als_antwort(async () => {
			const betraege = f.get('betraege') === 'an';
			// Mehr freigeben nur mit aktuellen Rechten. Einschränken und widerrufen geht auch bei einem Ausfall.
			if (was === 'anlegen' || (was === 'betraege' && betraege)) {
				await superuser_merken(true).catch(() => {
					throw new EingabeFehler('Kvit kann deine Rechte in Paperless gerade nicht prüfen. Versuche es später erneut.', 503);
				});
			}
			await darf_sein(locals.benutzer!);
			return ha_aendern(was, String(f.get('id') ?? ''), betraege);
		});
	},
	klopfen: am_klopfen(({ app, url }, ich) => klopfen(app, url, ich)),
	klopfen_zurueck: am_klopfen(({ app }) => zuruecknehmen(app)),
	klopfen_erlauben: am_klopfen(({ app, nr }, ich) => erlauben(app, nr, ich)),
	klopfen_ablehnen: am_klopfen(({ app, nr }) => ablehnen(app, nr)),
	paperless: async ({ request, locals }) => {
		const f = await request.formData();
		const text = (n: string) => String(f.get(n) ?? '').trim();
		return als_antwort(() => verbinden({ url: text('url'), schluessel: text('token'), link: text('link') }, locals.benutzer!));
	},
	/** Prüft Adresse und Schlüssel, sichert nur bei Erfolg und meldet Kvit gleich dort an. */
	styr_verbinden: async ({ request, locals, url }) => {
		const f = await request.formData();
		const text = (n: string) => String(f.get(n) ?? '').slice(0, 2000);
		return als_antwort(async () => {
			await darf_sein(locals.benutzer!, darf_jetzt);
			await styr_verbinden({ url: text('url'), schluessel: text('schluessel') }, { von: locals.benutzer!.id, eigene: url.origin });
		});
	},
	styr_trennen: async ({ locals }) =>
		als_antwort(async () => {
			await darf_sein(locals.benutzer!);
			await styr_trennen();
		}),
	styr_verhalten: async ({ request, locals }) => {
		const f = await request.formData();
		const was = f.get('was');
		if (was !== 'selbst' && was !== 'liste') return fail(400, { fehler: 'Diese Einstellung gibt es nicht.' });
		return als_antwort(async () => {
			await darf_sein(locals.benutzer!);
			await verhalten_setzen(was, f.get('an') === 'an');
		});
	}
};
