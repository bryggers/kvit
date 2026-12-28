import { createServer, type IncomingHttpHeaders } from 'node:http';
import { sql } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { benutzer, pushAnmeldung, zugang } from '#lib/server/db/schema';
import { eingang_vergessen, type Person } from '#lib/server/dokumente';
import { eigenes_vergessen, PaperlessFehler, stammdaten } from '#lib/server/paperless';
import { register_vergessen } from '#lib/server/register';
import { styr_vergessen } from '#lib/server/styr';
import { suche_vergessen } from '#lib/server/suche';
import { zugang_vergessen } from '#lib/server/zugang';
import { welt_bauen, welt_starten, type Welt } from '../werkzeuge/probewelt/welt';
import { PAPERLESS_URL, probewelt_unter } from './umgebung';

/** Was der Push-Dienst zu sehen bekäme: an wen und was (tests/setup.ts fängt es ab). */
export type Post = { an: string; titel: string; text: string; marke: string; pfad: string; zahl: number; gilt: number[] };
export const postfach: Post[] = [];

export async function leeren() {
	await db.execute(sql`truncate table benutzer, benutzer_bild, sitzung, push_anmeldung, dokument, gesehen, merker, zugang restart identity cascade`);
	zugang_vergessen();
	eingang_vergessen();
	postfach.length = 0;
	styr_vergessen();
}

let welt: Welt;
let zu: (() => Promise<unknown>) | undefined;
/** Eine frische Welt je Test; der Server dahinter läuft durch. */
export async function welt_an(): Promise<Welt> {
	welt = welt_bauen();
	if (!zu) {
		const { server, url } = await welt_starten(() => welt);
		probewelt_unter(url);
		zu = () => new Promise((r) => (server.closeAllConnections(), server.close(r)));
	}
	await stammdaten(true);
	eigenes_vergessen();
	register_neu();
	return welt;
}
/** Was der Test eben in der Welt geändert hat, soll Kvit gleich sehen, ohne auf den nächsten Lauf zu warten. */
export function register_neu() {
	register_vergessen();
	suche_vergessen();
}
/** Styr verbunden, ohne den Weg über die Einstellungen (tests/styr.test.ts). */
export async function styr_an(): Promise<void> {
	await db.insert(zugang).values({ dienst: 'styr', url: PAPERLESS_URL, schluessel: welt.styr.schluessel });
	styr_vergessen();
}
export const welt_aus = async () => {
	await zu?.();
	zu = undefined;
};

/** Eine Person mit einem Gerät. Die erste bekommt alles, die zweite nur Offenes, wie im Betrieb. */
export async function person(name: string, umfang: 'alles' | 'offen' = 'alles'): Promise<Person> {
	const [b] = await db
		.insert(benutzer)
		.values({ oidcSub: name, benutzername: name, anzeigename: `${name[0].toUpperCase()}${name.slice(1)} Muster`, umfang, neuAb: new Date(0) })
		.returning();
	await db.insert(pushAnmeldung).values({ benutzerId: b.id, endpunkt: name, p256dh: 'x', auth: 'x', geraetename: 'iPhone' });
	return b;
}

export const an = (name: string) => postfach.filter((p) => p.an === name);

/** `redirect()` und `error()` von SvelteKit werfen: auffangen und ansehen. */
export async function fangen<T>(tun: () => T | Promise<T>): Promise<{ wert?: Awaited<T>; wurf?: { status: number; location?: string; body?: { message: string } } }> {
	try {
		return { wert: await tun() };
	} catch (f) {
		if (typeof (f as { status?: unknown }).status !== 'number' || f instanceof PaperlessFehler) throw f;
		return { wurf: f as { status: number; location?: string; body?: { message: string } } };
	}
}

type Anfrage = { methode: string; pfad: string; kopf: IncomingHttpHeaders; koerper: string };
/** Ein kleiner Server, der antwortet, was der Test will. */
export async function gegenstelle(antwort: (a: Anfrage) => { status?: number; json?: unknown } | undefined) {
	const server = createServer(async (q, s) => {
		let koerper = '';
		for await (const t of q) koerper += t;
		const a = antwort({ methode: q.method!, pfad: new URL(q.url!, 'http://x').pathname, kopf: q.headers, koerper });
		s.writeHead(a?.status ?? (a ? 200 : 404), { 'content-type': 'application/json' });
		s.end(JSON.stringify(a?.json ?? {}));
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return {
		url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
		zu: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r())))
	};
}
