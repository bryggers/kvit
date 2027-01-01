/**
 * Anmeldung per OpenID Connect und die Sitzungen von Kvit. Ohne Anbieter
 * meldet man sich mit dem Konto aus Paperless an (paperless_konto.ts), die
 * Sitzungen sind dieselben.
 *
 * Kvit spricht den Anbieter selbst an (Authorization Code mit PKCE),
 * statt hinter einem Proxy zu stehen: Es nutzt die Identität inhaltlich,
 * die Home-Screen-App braucht lange, selbst gesteuerte Sitzungen, und
 * Push läuft am Anbieter vorbei (docs/architektur.md, „Anmeldung“).
 */
import { createHash } from 'node:crypto';
import * as oidc from 'openid-client';
import { and, desc, eq, like, not, sql } from 'drizzle-orm';
import type { Cookies } from '@sveltejs/kit';
import { db } from './db';
import { benutzer, dokument, sitzung } from './db/schema';
import type { Benutzer } from './db/schema';
import { beim_anbieter, hole_konfiguration, neuer_state, oidc_konfig, scopes_waehlen } from './anbieter';
import { anmeldung_konfig } from './anmeldung_konfig';
import { AnmeldeFehler } from './anmeldefehler';
import { sitzungen_verstummen } from './live';
import { eigenes_konto, konten_liste } from './paperless';
import { ist_paperless_konto } from './paperless_konto';

export const SITZUNGS_COOKIE = 'kvit_sitzung';
/** 90 Tage, bei Benutzung verlängert. Wer angemeldet ist, bleibt es, auch wenn der Anbieter gerade nicht erreichbar ist. */
export const SITZUNGSDAUER_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Cookies nur über HTTPS schicken, wenn die Anfrage über HTTPS kam. So
 * geht ein erster Start unter http://<adresse>:3000, und hinter einem
 * TLS-Proxy (ORIGIN=https://…) bleibt `secure` an.
 */
export function cookie_optionen(url: URL, max_age_s: number) {
	return {
		path: '/',
		httpOnly: true,
		secure: url.protocol === 'https:',
		sameSite: 'lax' as const,
		maxAge: max_age_s
	};
}

export function sitzungs_cookie_setzen(cookies: Cookies, url: URL, id: string) {
	cookies.set(SITZUNGS_COOKIE, id, cookie_optionen(url, SITZUNGSDAUER_MS / 1000));
}

/* ------------------------------------------------------------------ */
/* OIDC                                                                */
/* ------------------------------------------------------------------ */

/** Schritt 1: Wohin schicken wir den Browser? */
export async function anmeldung_beginnen(rueckruf_url: string, versuch = 0) {
	const konfig = await hole_konfiguration();
	const code_verifier = oidc.randomPKCECodeVerifier();
	const code_challenge = await oidc.calculatePKCECodeChallenge(code_verifier);
	const state = neuer_state(versuch);

	const ziel = oidc.buildAuthorizationUrl(konfig, {
		redirect_uri: rueckruf_url,
		scope: scopes_waehlen(oidc_konfig(), konfig.serverMetadata().scopes_supported, versuch),
		code_challenge,
		code_challenge_method: 'S256',
		state
	});

	return { ziel: ziel.href, code_verifier, state };
}

/** Schritt 2: Der Anbieter schickt zurück, wir holen die Ansprüche ab. */
export async function anmeldung_abschliessen(aktuelle_url: URL, code_verifier: string, erwarteter_state: string) {
	const tokens = await beim_anbieter((konfig) =>
		oidc.authorizationCodeGrant(konfig, aktuelle_url, { pkceCodeVerifier: code_verifier, expectedState: erwarteter_state })
	);

	let roh = tokens.claims() as Record<string, unknown> | undefined;
	if (!roh?.sub) throw new AnmeldeFehler('unbekannt', 'Der Anbieter hat kein sub geliefert.');
	// Manche Anbieter legen Name, E-Mail oder Gruppen nur in die Userinfo.
	if (!roh.preferred_username || !roh.name || !('groups' in roh)) {
		try {
			roh = { ...(await oidc.fetchUserInfo(await hole_konfiguration(), tokens.access_token, String(roh.sub))), ...roh };
		} catch (ursache) {
			console.error('[anmeldung] Userinfo nicht abrufbar, weiter mit dem ID-Token:', (ursache as Error).message);
		}
	}

	return {
		...ansprueche_lesen(roh),
		refresh_token: tokens.refresh_token ?? null
	};
}

export type Ansprueche = ReturnType<typeof ansprueche_lesen>;

/** Aus ID-Token oder Userinfo das, was Kvit vom Benutzer braucht. */
export function ansprueche_lesen(a: Record<string, unknown>) {
	const sub = String(a.sub);
	const vorname = typeof a.given_name === 'string' ? a.given_name : null;
	return {
		sub,
		benutzername: String(a.preferred_username ?? a.email ?? sub),
		anzeigename: String(a.name ?? vorname ?? a.preferred_username ?? 'Unbekannt'),
		email: typeof a.email === 'string' && a.email ? a.email : null,
		/** Nur ein ausdrückliches `false` zählt als unbestätigt. Manche schicken es als Text. */
		email_bestaetigt: String(a.email_verified) !== 'false',
		// Bei nur einer Gruppe schicken manche Anbieter keinen Array, sondern den Namen.
		gruppen: Array.isArray(a.groups) ? a.groups.map(String) : typeof a.groups === 'string' && a.groups ? [a.groups] : [],
		bild_url: bild_aus_anspruch(a.picture)
	};
}

/**
 * `picture` fehlt bei vielen Anbietern oder Konten – dann bleibt es bei
 * der Initiale oder einem eigenen Bild. Nur http(s) kommt durch, damit
 * nichts anderes (data:, javascript:) abgerufen wird.
 */
function bild_aus_anspruch(wert: unknown): string | null {
	if (typeof wert !== 'string' || wert.trim() === '') return null;
	try {
		const url = new URL(wert);
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
	} catch {
		return null;
	}
}

/**
 * Legt eine Person mit diesem sub an oder frischt sie auf. Der Anbieter
 * führt Name, E-Mail und Bild; Kvit hält eine Kopie für die
 * Fremdschlüssel. Wer hinein darf, entscheidet vorher `zulassen()`.
 */
export async function benutzer_uebernehmen(
	ansprueche: Pick<Ansprueche, 'sub' | 'benutzername' | 'anzeigename' | 'email' | 'bild_url'>,
	verbindung: Pick<typeof db, 'insert'> = db
): Promise<Benutzer> {
	const [eintrag] = await verbindung
		.insert(benutzer)
		.values({
			oidcSub: ansprueche.sub,
			benutzername: ansprueche.benutzername,
			anzeigename: ansprueche.anzeigename,
			email: ansprueche.email,
			bildUrl: ansprueche.bild_url,
			zuletztGesehenAm: new Date()
		})
		.onConflictDoUpdate({
			target: benutzer.oidcSub,
			set: {
				benutzername: ansprueche.benutzername,
				anzeigename: ansprueche.anzeigename,
				email: ansprueche.email,
				// Auch null wird geschrieben: Entfernt der Anbieter das Bild,
				// verschwindet es hier mit der nächsten Anmeldung.
				bildUrl: ansprueche.bild_url,
				zuletztGesehenAm: new Date()
			}
		})
		.returning();

	return eintrag;
}

/**
 * Wer hinein darf: Der Anbieter hat schon entschieden, dazu kommt auf
 * Wunsch eine Gruppe (OIDC_GRUPPEN). Die erste Person bekommt alles
 * gemeldet, jede weitere zunächst nur, was offen ist.
 */
export async function zulassen(a: Ansprueche): Promise<Benutzer> {
	const { gruppen } = oidc_konfig();
	if (gruppen.length && !gruppen.some((g) => a.gruppen.includes(g))) {
		throw new AnmeldeFehler('verboten', `${a.benutzername} ist in keiner der Gruppen ${gruppen.join(', ')}.`);
	}
	return person_aufnehmen(a);
}

/**
 * Dieselbe Person, bisher auf dem anderen Weg angemeldet: Wer von Paperless
 * auf OpenID Connect umstellt oder zurück, behält seine Haken und Geräte.
 * Der Benutzername genügt dafür, denn an ihm hängt auch, wessen Dokumente
 * jemand sieht.
 */
async function vom_anderen_weg(tx: Pick<typeof db, 'select' | 'update'>, a: { sub: string; benutzername: string }): Promise<{ id: string } | undefined> {
	const von_dort = like(benutzer.oidcSub, 'paperless:%');
	const [b] = await tx
		.select({ id: benutzer.id })
		.from(benutzer)
		.where(and(sql`lower(${benutzer.benutzername}) = ${a.benutzername.toLowerCase()}`, ist_paperless_konto(a.sub) ? not(von_dort) : von_dort))
		.orderBy(desc(benutzer.zuletztGesehenAm))
		.limit(1);
	if (b) await tx.update(benutzer).set({ oidcSub: a.sub }).where(eq(benutzer.id, b.id));
	return b;
}

const gleicher_name = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Am Benutzernamen hängt, wessen Dokumente jemand sieht, und beim Anbieter ändert ihn vielleicht jeder selbst (Pocket ID ab Werk). Wer sich
 * dort „admin“ nennt, soll hier nicht dessen Post lesen. Deshalb gilt der Name vom ersten Mal, solange es das Konto in Paperless gibt. Heißt
 * auch das inzwischen anders, gilt der neue. Antwortet Paperless nicht, bleibt es beim alten.
 *
 * Den Namen eines Superusers nimmt niemand nachträglich an, sobald noch jemand anders Kvit benutzt: Der darf hier den Zugang zu Paperless
 * ändern.
 */
async function name_der_gilt(a: { sub: string; benutzername: string }): Promise<string> {
	const alle = await db.select({ sub: benutzer.oidcSub, name: benutzer.benutzername }).from(benutzer);
	const personen = alle.filter((b) => !ist_paperless_konto(b.sub));
	const bekannt = personen.find((b) => b.sub === a.sub)?.name;
	const andere = personen.filter((b) => b.sub !== a.sub && gleicher_name(b.name, a.benutzername));
	if (!bekannt) {
		// Derselbe Name mit anderem sub ist dieselbe Person bei einem neuen Anbieter. „ANNA“ neben „anna“ ist jemand anders, und Kvit hielte beide für eine.
		if (andere.some((b) => b.name !== a.benutzername)) throw new AnmeldeFehler('verboten', `„${a.benutzername}“ gibt es in Kvit schon in anderer Schreibweise.`);
		// Den Namen von Kvits eigenem Konto hat beim Anbieter meist niemand, und Superuser ist es auch. Wer Kvit einrichtet, darf seins dafür nehmen und ist dann als Erster hier, oder war unter dem Namen schon da.
		if (personen.length && !alle.some((b) => gleicher_name(b.name, a.benutzername)) && gleicher_name(a.benutzername, await eigenes_konto().then((k) => k.name, () => ''))) throw new AnmeldeFehler('verboten', `„${a.benutzername}“ heißt in Paperless das Konto, mit dem Kvit arbeitet.`);
		return a.benutzername;
	}
	if (gleicher_name(bekannt, a.benutzername)) return a.benutzername;
	const konten = await konten_liste().catch(() => []);
	const superuser = personen.length > 1 && konten.some((k) => k.is_superuser && gleicher_name(k.username, a.benutzername));
	if (konten.length && !superuser && !konten.some((k) => gleicher_name(k.username, bekannt)) && !andere.length) return a.benutzername;
	console.warn(`[anmeldung] ${bekannt} heißt beim Anbieter jetzt ${JSON.stringify(a.benutzername.slice(0, 100))}. In Kvit bleibt es bei ${bekannt}${superuser ? '. Der neue Name gehört in Paperless einem Superuser. Stimmt er, steht in der Anleitung, wie du ihn einträgst.' : ', solange es das Konto in Paperless gibt.'}`);
	return bekannt;
}

export async function person_aufnehmen(anspruch: Parameters<typeof benutzer_uebernehmen>[0]): Promise<Benutzer> {
	const ueber_oidc = !ist_paperless_konto(anspruch.sub);
	const a = ueber_oidc ? { ...anspruch, benutzername: await name_der_gilt(anspruch) } : anspruch;
	// Der nächste Lauf meldete ihn nur wieder ab (paperless_konto.ts › konten_nachziehen).
	if (ueber_oidc && (await konten_liste().catch(() => [])).some((k) => k.is_active === false && gleicher_name(k.username, a.benutzername))) throw new AnmeldeFehler('verboten', `„${a.benutzername}“ ist in Paperless abgeschaltet.`);
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(1802921332)`);
		const [bekannt] = await tx.select({ id: benutzer.id, name: benutzer.benutzername }).from(benutzer).where(eq(benutzer.oidcSub, a.sub));
		const da = bekannt ?? (await vom_anderen_weg(tx, a));
		const andere = da ? 1 : (await tx.select({ id: benutzer.id }).from(benutzer).limit(1)).length;
		const b = await benutzer_uebernehmen(a, tx);
		// Heißt jemand beim Anbieter jetzt so wie ein anderes Konto in Paperless, ist dessen Post für diese Person neu.
		if (bekannt && bekannt.name !== b.benutzername) await tx.update(dokument).set({ neuSeit: new Date() }).where(sql`lower(${dokument.besitzer}) = ${b.benutzername.toLowerCase()}`);
		if (da) return b;
		const [neu] = await tx
			.update(benutzer)
			.set(andere ? { umfang: 'offen' } : { umfang: 'alles', neuAb: new Date(0) })
			.where(eq(benutzer.id, b.id))
			.returning();
		return neu;
	});
}

/** Für die Schein-Anmeldung in `npm run dev` (hooks.server.ts). */
export async function benutzer_nach_namen(name: string): Promise<Benutzer | null> {
	const [b] = await db.select().from(benutzer).where(eq(benutzer.benutzername, name)).limit(1);
	return b ?? null;
}

/* ------------------------------------------------------------------ */
/* Sitzungen                                                           */
/* ------------------------------------------------------------------ */

/**
 * In der Datenbank steht nur der SHA-256 der Sitzung, sie selbst nur im
 * Cookie. Wer die Datenbank oder eine Sicherung liest, ist damit noch
 * nicht angemeldet. Bei 244 Bit Zufall genügt ein einfacher Hash.
 */
export const sitzungs_hash = (sitzungs_id: string) => createHash('sha256').update(sitzungs_id).digest('hex');

/** Gibt es sie noch? Mit dem Hash, wie er in der Datenbank steht. */
export const sitzung_da = async (hash: string) => (await db.$count(sitzung, eq(sitzung.id, hash))) > 0;

/** `id` ist die Sitzung fürs Cookie. */
export async function sitzung_anlegen(
	benutzer_id: string,
	refresh_token: string | null = null
): Promise<{
	id: string;
	laeuft_ab_am: Date;
}> {
	const id = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');
	const laeuft_ab_am = new Date(Date.now() + SITZUNGSDAUER_MS);
	await db
		.insert(sitzung)
		.values({ id: sitzungs_hash(id), benutzerId: benutzer_id, laeuftAbAm: laeuft_ab_am, refreshToken: refresh_token });
	return { id, laeuft_ab_am };
}

/**
 * Prueft die Sitzung und verlaengert sie, hoechstens einmal am Tag. So
 * laeuft sie erst nach 90 Tagen ohne Benutzung ab.
 */
export async function sitzung_pruefen(
	sitzungs_id: string
): Promise<{ benutzer: Benutzer; verlaengert_bis?: Date } | null> {
	const hash = sitzungs_hash(sitzungs_id);
	const treffer = await db
		.select({ sitzung, benutzer })
		.from(sitzung)
		.innerJoin(benutzer, eq(sitzung.benutzerId, benutzer.id))
		.where(eq(sitzung.id, hash))
		.limit(1);

	if (treffer.length === 0) return null;

	const eintrag = treffer[0];
	if (eintrag.sitzung.laeuftAbAm.getTime() < Date.now()) {
		await db.delete(sitzung).where(eq(sitzung.id, hash));
		return null;
	}

	// Nicht erst ab der Hälfte: Je nach Zeitpunkt reichte eine Pause sonst nur für 45 statt 90 Tage.
	if (eintrag.sitzung.laeuftAbAm.getTime() < Date.now() + SITZUNGSDAUER_MS - 24 * 60 * 60_000) {
		const neu = new Date(Date.now() + SITZUNGSDAUER_MS);
		// Scheitert das, etwa auf voller Platte, gilt die Anmeldung trotzdem weiter.
		const ging = await db.update(sitzung).set({ laeuftAbAm: neu }).where(eq(sitzung.id, hash)).then(() => true, () => false);
		if (ging) return { benutzer: eintrag.benutzer, verlaengert_bis: neu };
	}

	return { benutzer: eintrag.benutzer };
}

/**
 * Abmelden: Sitzung löschen und ihr Refresh-Token beim
 * Anbieter widerrufen, wenn er dafür einen Endpunkt nennt. Der Widerruf
 * ist ein Versuch – ist der Anbieter nicht erreichbar, ist die Sitzung
 * trotzdem weg.
 */
export const sitzung_beenden = (sitzungs_id: string) => sitzung_beenden_hash(sitzungs_hash(sitzungs_id));

/** Dasselbe für eine Sitzung, wie sie in der Datenbank steht. */
export async function sitzung_beenden_hash(hash: string) {
	const [weg] = await db
		.delete(sitzung)
		.where(eq(sitzung.id, hash))
		.returning({ refreshToken: sitzung.refreshToken });
	sitzungen_verstummen([{ id: hash }]);
	await refresh_token_widerrufen(weg?.refreshToken);
}

/** Alle Kvit-Sitzungen einer Person beenden, auch laufende Seiten und Geräte. */
export async function benutzer_sitzungen_beenden(benutzer_id: string) {
	const weg = await db
		.delete(sitzung)
		.where(eq(sitzung.benutzerId, benutzer_id))
		.returning({ id: sitzung.id, refreshToken: sitzung.refreshToken });
	sitzungen_verstummen(weg);
	await Promise.all(weg.map((s) => refresh_token_widerrufen(s.refreshToken)));
	return weg.length;
}

/** Best effort: Kvit hat die Sitzung schon beendet, falls der Anbieter nicht antwortet. */
async function refresh_token_widerrufen(token: string | null | undefined) {
	if (!token || !anmeldung_konfig().oidc) return;
	try {
		const konfig = await hole_konfiguration();
		if (!konfig.serverMetadata().revocation_endpoint) return;
		await Promise.race([
			beim_anbieter((k) => oidc.tokenRevocation(k, token, { token_type_hint: 'refresh_token' })),
			new Promise((_, nein) => setTimeout(() => nein(new Error('keine Antwort nach 3 s')), 3000))
		]);
	} catch (ursache) {
		console.error('[abmelden] Refresh-Token nicht widerrufen:', (ursache as Error).message);
	}
}

/**
 * Wohin nach der Anmeldung: nur ein Pfad in Kvit, nie eine fremde
 * Adresse ("//host", "/\host" wären für den Browser eine).
 */
export function weiter_lesen(wert: string | null | undefined, standard = '/'): string {
	if (!wert?.startsWith('/')) return standard;
	// So lesen, wie es der Browser täte: Aus „//x“, „/\x“ und „/<Tab>/x“ macht er einen fremden Host.
	const hier = 'http://kvit.invalid';
	if (!URL.canParse(wert, hier)) return standard;
	const u = new URL(wert, hier);
	// Aus „/.//x“ wird dabei wieder „//x“.
	return u.origin === hier && !u.pathname.startsWith('//') ? u.pathname + u.search + u.hash : standard;
}
