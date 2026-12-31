/**
 * Anmelden mit dem Konto aus Paperless, für Haushalte ohne OpenID Connect.
 *
 * Eigene Passwörter hat Kvit nicht. Es reicht Name und Passwort an
 * Paperless weiter und behält davon nur, wer es war. Das passt auch zum
 * Rest: Wer welches Dokument sieht, hängt ohnehin am Konto dort.
 *
 * Geprüft wird mit einer Basic-Anmeldung, die hinterlässt in Paperless
 * nichts. Hat jemand dort einen zweiten Faktor, geht nur /api/token/.
 * Paperless legt dabei ein API-Token an, falls die Person noch keins hat;
 * Kvit benutzt es einmal, um zu erfahren, wer es ist, und vergisst es.
 */
import { eq, inArray, like, not } from 'drizzle-orm';
import { anmeldung_konfig } from './anmeldung_konfig';
import { gebremst, type Urteil } from './bremse';
import { db } from './db';
import { benutzer, pushAnmeldung, sitzung } from './db/schema';
import { sitzungen_verstummen } from './live';
import { konten_liste, PaperlessFehler, type PlKonto } from './paperless';
import { umfang_setzen } from './umfang';
import { woran } from './woran';
import { paperless_zugang } from './zugang';

/** Woran `benutzer.oidc_sub` ein Konto aus Paperless erkennt. Die Nummer bleibt, auch wenn sich der Name ändert. */
const VORSATZ = 'paperless:';
const kennung = (id: number) => `${VORSATZ}${id}`;
export const ist_paperless_konto = (sub: string | null) => sub?.startsWith(VORSATZ) ?? false;

export type Konto = { sub: string; benutzername: string; anzeigename: string; email: string | null; bild_url: null };

const name_von = (k: { username: string; first_name?: string; last_name?: string }) => [k.first_name, k.last_name].filter(Boolean).join(' ').trim() || k.username;

/** - `code`: Das Passwort stimmt, es fehlt der zweite Faktor.
 *  - `rechte`: Das Konto stimmt, darf in Paperless aber keine Dokumente ansehen. */
export type Ergebnis = { konto: Konto } | { fehlt: 'falsch' | 'code' | 'code_falsch' | 'einstellungen' | 'rechte' | 'zu_oft' };

async function fragen(pfad: string, kopf: Record<string, string>, koerper?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
	const { url } = await paperless_zugang();
	let r: Response;
	try {
		r = await fetch(`${url}${pfad}`, {
			...(url === process.env.PAPERLESS_INTERN && { redirect: 'error' }),
			method: koerper ? 'POST' : 'GET',
			headers: { accept: 'application/json; version=10', ...(koerper ? { 'content-type': 'application/json' } : {}), ...kopf },
			body: koerper ? JSON.stringify(koerper) : undefined,
			signal: AbortSignal.timeout(10_000)
		});
	} catch (f) {
		throw new PaperlessFehler(`Paperless antwortet nicht: ${woran(f)}`, 0);
	}
	const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
	if (r.status >= 500 || r.status === 404 || r.status === 406) throw new PaperlessFehler(`Paperless meldet ${r.status} für ${pfad}`, r.status);
	return { status: r.status, json };
}

type Einstellungen = { user?: { id: number; username: string; first_name?: string; last_name?: string }; permissions?: string[] };

function konto_aus({ status, json }: { status: number; json: Record<string, unknown> }): Ergebnis {
	const { user, permissions } = json as Einstellungen;
	if (status === 403) return { fehlt: 'einstellungen' };
	// Etwa die Anmeldeseite eines Proxys davor. Das sagt nichts über Name und Passwort.
	if (status !== 200 || !user) throw new PaperlessFehler(`Paperless gibt über das Konto keine Auskunft (${status}).`, status);
	if (!permissions?.includes('view_document')) return { fehlt: 'rechte' };
	return { konto: { sub: kennung(user.id), benutzername: user.username, anzeigename: name_von(user), email: null, bild_url: null } };
}

/** Fragt Paperless, ob Name und Passwort stimmen und wer das ist. */
export async function konto_pruefen(name: string, passwort: string, code: string): Promise<Ergebnis> {
	// Ein Doppelpunkt trennt bei Basic den Namen vom Passwort, in einem Namen kann er also nicht stehen. Unsichtbare Zeichen
	// schneidet Paperless vielleicht ab: Für die Bremse wäre es jedes Mal ein neuer Name, dort immer derselbe.
	if (!name || !passwort || /[:\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)) return { fehlt: 'falsch' };
	if (!code) {
		const r = await fragen('/api/ui_settings/', { authorization: `Basic ${Buffer.from(`${name}:${passwort}`, 'utf8').toString('base64')}` });
		if (r.status !== 401) return konto_aus(r);
		// Das sagt Paperless erst, wenn das Passwort stimmt.
		return { fehlt: /MFA/i.test(String(r.json.detail)) ? 'code' : 'falsch' };
	}
	const t = await fragen('/api/token/', {}, { username: name, password: passwort, code: code.replace(/\s/g, '') });
	if (t.status === 429) return { fehlt: 'zu_oft' };
	if (t.status !== 200 || typeof t.json.token !== 'string') return { fehlt: /MFA/i.test(JSON.stringify(t.json)) ? 'code_falsch' : 'falsch' };
	return konto_aus(await fragen('/api/ui_settings/', { authorization: `Token ${t.json.token}` }));
}

const URTEIL: Record<'konto' | (Ergebnis & { fehlt: string })['fehlt'], Urteil> = { konto: 'gut', falsch: 'falsch', code_falsch: 'falsch', code: 'offen', rechte: 'offen', zu_oft: 'offen' };

/** Paperless erlaubt 150 Zeichen. Die Bremse merkt sich jeden Namen, und ohne Grenze wären das ein paar Megabyte je Anfrage. */
const zu_lang = (name: string, passwort: string, code: string) => name.trim().length > 150 || passwort.length > 1024 || code.length > 100;

/** Dasselbe hinter der Bremse. */
export const mit_paperless_anmelden = async (name: string, passwort: string, code: string, adresse: string, jetzt = Date.now()): Promise<{ wert?: Ergebnis; warten_ms: number }> =>
	zu_lang(name, passwort, code) ? { wert: { fehlt: 'falsch' }, warten_ms: 0 } : gebremst(
		name,
		adresse,
		async () => {
			const wert = await konto_pruefen(name.trim(), passwort, code.trim());
			return { wert, urteil: URTEIL['konto' in wert ? 'konto' : wert.fehlt] };
		},
		jetzt
	);

/** Überall abgemeldet, und keine Mitteilungen mehr. */
export async function hinaus(ids: string[]): Promise<number> {
	if (ids.length === 0) return 0;
	const weg = await db.delete(sitzung).where(inArray(sitzung.benutzerId, ids)).returning({ id: sitzung.id });
	sitzungen_verstummen(weg);
	await db.delete(pushAnmeldung).where(inArray(pushAnmeldung.benutzerId, ids));
	return weg.length;
}

/**
 * Hat der Haushalt den Weg gewechselt, gelten Anmeldungen vom bisherigen
 * nicht weiter: Wer beim neuen Anbieter nicht hineinkäme, bliebe sonst
 * drin, und niemand sähe nach. Beim Start (hooks.server.ts).
 */
export async function alten_weg_schliessen(): Promise<void> {
	const { paperless } = anmeldung_konfig();
	const von_dort = like(benutzer.oidcSub, `${VORSATZ}%`);
	const andere = await db.select({ id: benutzer.id }).from(benutzer).where(paperless ? not(von_dort) : von_dort);
	const n = await hinaus(andere.map((b) => b.id));
	if (n) console.log(`[anmeldung] ${n} Sitzung(en) von der bisherigen Anmeldung beendet.`);
}

/** Superuser dürfen alles, sonst zählt das Recht am Konto oder an einer seiner Gruppen. */
const darf_ansehen = (k: PlKonto) => k.is_active !== false && (k.is_superuser || [...(k.user_permissions ?? []), ...(k.inherited_permissions ?? [])].some((r) => r.split('.').at(-1) === 'view_document'));

const KONTEN_MS = 5 * 60_000;
let zuletzt_nachgezogen = 0;
/** Für Tests. */
export const konten_vergessen = () => (zuletzt_nachgezogen = 0);

/**
 * Wer in Paperless gesperrt oder gelöscht ist, soll auch hier nichts mehr
 * sehen und keine Mitteilungen bekommen, und auf seinen Haken wartet
 * niemand mehr. Dazu zieht Kvit geänderte Namen nach: An ihnen hängt, wessen
 * Dokumente jemand sieht. Mit jedem Lauf (takt.ts), aber höchstens alle fünf
 * Minuten; scheitert es, versucht es der nächste wieder.
 *
 * Über OpenID Connect führt der Anbieter Namen und Rechte. Nur wessen Konto
 * in Paperless abgeschaltet ist, der ist auch hier draußen: So wird man
 * jemanden los, der ausgezogen ist.
 */
export async function konten_nachziehen(jetzt = Date.now()): Promise<void> {
	if (jetzt - zuletzt_nachgezogen < KONTEN_MS) return;
	if (!anmeldung_konfig().paperless) {
		const aus = new Set((await konten_liste()).filter((k) => k.is_active === false).map((k) => k.username.toLowerCase()));
		const personen = aus.size ? await db.select().from(benutzer).where(not(like(benutzer.oidcSub, `${VORSATZ}%`))) : [];
		for (const b of personen.filter((b) => aus.has(b.benutzername.toLowerCase()))) {
			if (await hinaus([b.id])) console.log(`[anmeldung] ${b.benutzername} ist in Paperless abgeschaltet und hier abgemeldet.`);
		}
		zuletzt_nachgezogen = jetzt;
		return;
	}
	const personen = await db.select().from(benutzer).where(like(benutzer.oidcSub, `${VORSATZ}%`));
	if (personen.length === 0) return;
	const konten = new Map((await konten_liste()).map((k) => [kennung(k.id), k]));
	// Das Konto von Kvit selbst steht immer darin. Eine leere Liste ist eine Störung und wirft niemanden hinaus.
	if (konten.size === 0) return;
	for (const b of personen) {
		const k = konten.get(b.oidcSub!);
		if (k && darf_ansehen(k)) {
			const neu = { benutzername: k.username, anzeigename: name_von(k) };
			if (neu.benutzername !== b.benutzername || neu.anzeigename !== b.anzeigename) await db.update(benutzer).set(neu).where(eq(benutzer.id, b.id));
			continue;
		}
		const n = await hinaus([b.id]);
		await umfang_setzen(b.id, 'offen');
		if (n) console.log(`[anmeldung] ${b.benutzername} ist in Paperless ${k ? 'gesperrt' : 'gelöscht'} und hier abgemeldet.`);
	}
	zuletzt_nachgezogen = jetzt;
}
