import { randomBytes, timingSafeEqual } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { PAPERLESS_LINK, PAPERLESS_TOKEN, PAPERLESS_URL } from '$app/env/private';
import { adressen_lesen, link_lesen } from '#lib/zugang';
import { db } from './db';
import { benutzer, dokument, merker, zugang } from './db/schema';
import { EingabeFehler } from './fehler';
import { lesemodus_setzen, nur_lesen } from './lesemodus';
import { pruefen } from './paperless';
import { paperless_zugang, zugang_sichern } from './zugang';

const MODUS = 'paperless_lesemodus';
let offen: { code: Buffer; datei: string; starten: () => void } | undefined;
export const einmalig = () => !!offen;

export async function vorbereiten(starten: () => void, datei = '/tmp/kvit-einrichten') {
	if (!!PAPERLESS_URL !== !!PAPERLESS_TOKEN) throw new Error('PAPERLESS_URL und PAPERLESS_TOKEN zusammen setzen oder beide leer lassen.');
	const [modus] = await db.select().from(merker).where(eq(merker.name, MODUS));
	lesemodus_setzen(modus?.wert === 'an');
	if (PAPERLESS_URL || (await paperless_zugang()).url) return starten();

	// Fehlt nach einem Umzug die .env, darf der bisherige Bestand nicht an ein neues Archiv geraten.
	for (const t of [benutzer, dokument, zugang, merker]) {
		if ((await db.select().from(t).limit(1)).length) throw new Error('Kvit hat bereits Daten. Bitte PAPERLESS_URL und PAPERLESS_TOKEN wiederherstellen.');
	}
	const code = randomBytes(32).toString('hex');
	const adresse = new URL('/einrichten', process.env.ORIGIN);
	adresse.hash = code;
	await unlink(datei).catch((e) => { if (e.code !== 'ENOENT') throw e; });
	await writeFile(datei, adresse.href + '\n', { mode: 0o600, flag: 'wx' });
	offen = { code: Buffer.from(code), starten, datei };
	console.log('Kvit: Einmaligen Link am Server mit docker compose exec kvit cat /tmp/kvit-einrichten abrufen.');
}

export async function erstmals(code: string, adresse: string, schluessel: string, lesen: boolean) {
	const jetzt = offen;
	const eingabe = Buffer.from(code);
	if (!jetzt || eingabe.length !== jetzt.code.length || !timingSafeEqual(eingabe, jetzt.code))
		throw new EingabeFehler('Öffne den einmaligen Link vom Server.', 403);
	const url = adressen_lesen(adresse)[0];
	if (!url || !/^[\x21-\x7e]{1,1000}$/.test(schluessel)) throw new EingabeFehler('Bitte Adresse und API-Token prüfen.');
	const z = { url, schluessel, link: PAPERLESS_LINK ?? null };
	const lesend = lesen || nur_lesen();
	let befund = await pruefen(z, lesend);
	// Die Adresszeile von Paperless enthält oft /dashboard. Ein echter Installationspfad hat Vorrang.
	if ('kein_paperless' in befund) {
		const basis = link_lesen(url);
		if (basis && basis !== url) {
			z.url = basis;
			befund = await pruefen(z, lesend);
		}
	}
	if ('fehler' in befund) throw new EingabeFehler(befund.fehler, 422);
	// Der eindeutige Merker und der Zugang werden gemeinsam gespeichert, auch bei zwei offenen Formularen.
	await zugang_sichern(z, null, async (tx) => {
		const neu = await tx.insert(merker).values({ name: MODUS, wert: lesen ? 'an' : 'aus' }).onConflictDoNothing().returning();
		if (!neu.length) throw new EingabeFehler('Paperless ist schon verbunden.', 409);
	});
	offen = undefined;
	lesemodus_setzen(lesen);
	await unlink(jetzt.datei).catch(() => undefined);
	jetzt.starten();
}
