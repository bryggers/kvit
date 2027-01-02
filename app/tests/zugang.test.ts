/** Paperless in den Einstellungen: wer es ändern darf, was Kvit vorher prüft, und wann wieder die Umgebung gilt. */
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db';
import { dokument, gesehen, zugang } from '#lib/server/db/schema';
import { gesehen_setzen, nachziehen, neue, type Person } from '#lib/server/dokumente';
import { paperless_stand, paperless_weg } from '#lib/server/metriken';
import { befund_deuten, link } from '#lib/server/paperless';
import { lauf } from '#lib/server/takt';
import { paperless_zugang, zugang_vergessen } from '#lib/server/zugang';
import { adressen_lesen, link_lesen, selbe_adresse } from '#lib/zugang';
import { actions, load } from '../src/routes/einstellungen/+page.server';
import { bestand, neues, welt_bauen, welt_starten, type Welt } from '../werkzeuge/probewelt/welt';
import { gegenstelle, leeren, person, postfach, welt_an, welt_aus } from './hilfe';
import { PAPERLESS_URL, probewelt_unter, umgebung_setzen } from './umgebung';

/** Steht unter einer Adresse noch einmal und zählt, was dort ankommt. */
async function server(welt: () => Welt) {
	let gefragt = 0;
	const { server, url } = await welt_starten(() => (gefragt++, welt()));
	const s = { url, gefragt: () => gefragt, zu: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
	offen.push(s.zu);
	return s;
}
const offen: (() => Promise<void>)[] = [];

let w: Welt;
let hier: string;
let anna: Person;
let ben: Person;
beforeEach(async () => {
	await leeren();
	w = await welt_an();
	hier = PAPERLESS_URL;
	w.token = 'test';
	w.konten[0].is_superuser = true;
	bestand(w);
	[anna, ben] = [await person('anna'), await person('ben', 'offen')];
	await lauf();
	neues(w);
	await lauf();
	postfach.length = 0;
});
afterEach(async () => {
	vi.unstubAllEnvs();
	probewelt_unter(hier);
	umgebung_setzen();
	for (const zu of offen.splice(0)) await zu();
});
afterAll(welt_aus);

/** Das Blatt abschicken. */
async function aendern(p: Person, o: { url?: string; token?: string; link?: string }) {
	const body = new FormData();
	for (const [k, v] of Object.entries({ url: hier, token: '', link: '', ...o })) body.set(k, v);
	const r = (await (actions.paperless as (e: unknown) => unknown)({ request: new Request('https://kvit.test/einstellungen', { method: 'POST', body }), locals: { benutzer: p } })) as { status?: number; data?: { fehler: string } };
	return r.data ? { status: r.status, fehler: r.data.fehler } : 'verbunden';
}
const einstellungen = async (p: Person) => (await load({ locals: { benutzer: p } } as never)) as { paperless: string; paperless_fehler: boolean; zugang: { url: string; link: string | null } | null };
const gefuehrt = () => db.select({ id: dokument.id, titel: dokument.titel, erledigt: dokument.erledigtAm }).from(dokument).orderBy(dokument.id);
const LINK = 'https://paper.example.org';
/** Nichts gesichert, es gilt die Umgebung. */
const aus_der_umgebung = async () => expect([await paperless_zugang(), await db.select().from(zugang)]).toEqual([{ url: hier, schluessel: 'test', link: LINK }, []]);

describe('Paperless auf demselben Gerät', () => {
	const hier_im_netz = new URL('http://homeassistant.local:3400/dokument/7');

	test('ohne eigenen Port bleibt das Original in Kvit, mit Port geht es direkt zum Beleg', async () => {
		vi.stubEnv('PAPERLESS_INTERN', hier);
		await aendern(anna, { link: '' });
		expect(await link(7, hier_im_netz)).toBeNull();
		vi.stubEnv('PAPERLESS_LOKALER_PORT', '8000');
		expect(await link(7, hier_im_netz)).toBe('http://homeassistant.local:8000/documents/7/details');
		expect(await link(7, new URL('https://kvit.example.org'))).toBeNull();
		expect(await link(7, new URL('http://kvit.example.org'))).toBeNull();
	});

	test('eine eigene Browseradresse oder ein anderer Zugang hat Vorrang', async () => {
		vi.stubEnv('PAPERLESS_INTERN', hier);
		vi.stubEnv('PAPERLESS_LOKALER_PORT', '8000');
		expect(await link(7, hier_im_netz)).toBe('https://paper.example.org/documents/7/details');
		const neu = await server(() => w);
		await aendern(anna, { url: neu.url, token: 'test' });
		expect(await link(7, hier_im_netz)).toBe(neu.url + '/documents/7/details');
	});
});

describe('Umziehen', () => {
	test('dasselbe Paperless unter einer neuen Adresse gilt sofort und nach einem Neustart', async () => {
		const neu = await server(() => w);
		const vorher = await gefuehrt();
		expect(vorher.length).toBeGreaterThan(5);
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
		zugang_vergessen();
		expect(await paperless_zugang()).toEqual({ url: neu.url, schluessel: 'test', link: null });

		const bisher = neu.gefragt();
		let alte = 0;
		w.stoerung = () => void alte++;
		await lauf();
		expect(neu.gefragt()).toBeGreaterThan(bisher);
		// Beide Adressen zeigen auf dieselbe Welt: Kam alles über die neue, sind es gleich viele.
		expect(alte).toBe(neu.gefragt() - bisher);
		// Nichts kam doppelt, nichts ging verloren, und niemand bekam eine Mitteilung.
		expect(await gefuehrt()).toEqual(vorher);
		expect(postfach).toEqual([]);
	});

	test('was in Paperless gelöscht wurde, hält den Umzug nicht auf', async () => {
		const fehlt = (await gefuehrt()).slice(1, 4).map((d) => d.id);
		const kopie = { ...w, dokumente: w.dokumente.filter((d) => !fehlt.includes(d.id)) };
		const neu = await server(() => kopie);
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
	});

	test('was seit dem Export abgehakt wurde, bleibt es, und dort leert sich der Posteingang', async () => {
		const export_von_vorhin = { ...w, aenderungen: [] as string[], dokumente: w.dokumente.map((d) => ({ ...d, tags: [...d.tags] })) };
		const ids = (await gefuehrt()).slice(0, 5).map((d) => d.id);
		await gesehen_setzen(ids, true, anna);
		const vorher = [await db.select().from(gesehen), (await neue(anna)).map((x) => x.d.id)];
		expect(vorher[0]).toHaveLength(5);
		const neu = await server(() => export_von_vorhin);
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
		for (let i = 0; i < 2; i++) await lauf();
		expect([await db.select().from(gesehen), (await neue(anna)).map((x) => x.d.id)]).toEqual(vorher);
		expect(export_von_vorhin.dokumente.filter((d) => ids.includes(d.id)).flatMap((d) => d.tags)).toEqual([]);
		// Legt dort danach jemand etwas zurück, gilt das wieder.
		export_von_vorhin.dokumente.find((d) => d.id === ids[0])!.tags = [2];
		await lauf();
		expect((await neue(anna)).map((x) => x.d.id)).toContain(ids[0]);
	});

	test('auch wenn der Wechsel mitten in einen Lauf fällt', async () => {
		// Mehr als in eine Anfrage passen: Der Lauf holt sie in zwei Portionen, und dazwischen zieht Paperless um.
		const viele = Array.from({ length: 130 }, (_, i) => w.ablegen({ title: `Beleg ${i}`, content: '', tags: [], added: new Date(Date.now() - (200 - i) * 1000).toISOString() }));
		await db.insert(dokument).values(viele.map((d) => ({ id: d.id, titel: d.title, datum: d.created, hinzugefuegtAm: new Date(d.added), eingang: false, stand: 'gelesen', gemeldetAm: new Date() })));
		await db.insert(gesehen).values(viele.map((d) => ({ dokumentId: d.id, benutzerId: anna.id })));
		const export_von_vorhin = { ...w, dokumente: w.dokumente.map((d) => ({ ...d, tags: [2] })) };
		const neu = await server(() => export_von_vorhin);
		w.unterwegs = async (weg) => {
			if (!weg.includes('id__in')) return;
			w.unterwegs = undefined;
			expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
		};
		await nachziehen(true);
		expect(w.unterwegs).toBeUndefined();
		expect(await db.select().from(gesehen)).toHaveLength(130);
	});

	test('ein neuer Token an derselben Adresse, auch wenn der alte schon nicht mehr gilt', async () => {
		w.token = 'frisch';
		await expect(lauf()).rejects.toThrow('401');
		expect(await einstellungen(anna)).toMatchObject({ paperless: 'Token gilt nicht mehr', paperless_fehler: true, zugang: { url: hier } });
		expect(await aendern(anna, { token: 'test' })).toEqual({ status: 422, fehler: 'Paperless kennt diesen Token nicht.' });
		expect(await aendern(anna, { token: 'frisch' })).toBe('verbunden');
		expect(await einstellungen(anna)).toMatchObject({ paperless: expect.stringMatching(/^verbunden, /), paperless_fehler: false });
		await lauf();
	});

	test('ist die alte Adresse tot, geht es trotzdem', async () => {
		const neu = await server(() => w);
		w.gestoert = true;
		await expect(lauf()).rejects.toThrow('503');
		expect((await einstellungen(anna)).paperless).toBe('antwortet nicht');
		w.gestoert = false;
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
	});

	test('ein Lauf, der noch die alte Adresse fragte, sagt über die neue nichts', async () => {
		const gesund = { ...w };
		const neu = await server(() => gesund);
		w.gestoert = true;
		w.unterwegs = async () => {
			w.unterwegs = undefined;
			expect(await aendern(anna, { url: neu.url, token: 'test' })).toBe('verbunden');
		};
		await expect(lauf()).rejects.toThrow('503');
		expect(await einstellungen(anna)).toMatchObject({ paperless: expect.stringMatching(/^verbunden, /), paperless_fehler: false });
		await lauf();
	});

	test('in der Umgebung darf die Adresse anders geschrieben sein', async () => {
		probewelt_unter(hier.replace('127.0.0.1', 'LOCALHOST') + '/');
		expect(await aendern(anna, { url: PAPERLESS_URL, link: 'papier.example.org' })).toBe('verbunden');
	});

	test('nur die Adresse im Browser braucht keinen Token', async () => {
		expect(await link(7)).toBe('https://paper.example.org/documents/7/details');
		expect(await aendern(anna, { link: 'papier.example.org/' })).toBe('verbunden');
		expect(await link(7)).toBe('https://papier.example.org/documents/7/details');
		expect(await aendern(anna, { link: '' })).toBe('verbunden');
		expect(await link(7)).toBe(`${hier}/documents/7/details`);
		expect(await aendern(anna, { link: 'javascript:alert(1)' })).toMatchObject({ status: 400, fehler: expect.stringContaining('„Im Browser“') });
	});

	test('die Adresse aus der Adresszeile stimmt auch', async () => {
		expect(await aendern(anna, { url: `${hier}/dashboard`, token: 'test' })).toBe('verbunden');
		expect((await paperless_zugang()).url).toBe(hier);
	});
});

describe('Wer darf', () => {
	test('nur Superuser: Alle anderen sehen es nicht, und es geht keine Anfrage hinaus', async () => {
		const neu = await server(() => w);
		expect([(await einstellungen(anna)).zugang, (await einstellungen(ben)).zugang]).toEqual([{ url: hier, link: 'https://paper.example.org' }, null]);
		expect(await aendern(ben, { url: neu.url, token: 'test' })).toEqual({ status: 403, fehler: 'Das kann nur, wer in Paperless Superuser ist.' });
		expect(neu.gefragt()).toBe(0);
		await aus_der_umgebung();
	});

	test('wem es in Paperless eben genommen wurde, der darf es sofort nicht mehr', async () => {
		w.konten[0].is_superuser = false;
		expect(await aendern(anna, { token: 'test' })).toMatchObject({ status: 403 });
		Object.assign(w.konten[0], { is_superuser: true, is_active: false });
		expect(await aendern(anna, { token: 'test' })).toMatchObject({ status: 403 });
	});

	test('der Token kommt nie zurück in den Browser', async () => {
		w.token = 'streng-geheim';
		await aendern(anna, { token: 'streng-geheim' });
		expect(await paperless_zugang()).toMatchObject({ schluessel: 'streng-geheim' });
		expect(JSON.stringify(await einstellungen(anna))).not.toContain('streng-geheim');
	});
});

describe('Was abgelehnt wird, ändert nichts', () => {
	afterEach(aus_der_umgebung);

	test('ein anderes Paperless: andere Dokumente unter denselben Nummern, oder gar keine davon', async () => {
		await db.insert(gesehen).values({ dokumentId: (await gefuehrt())[0].id, benutzerId: anna.id });
		const vorher = [await gefuehrt(), await db.select().from(gesehen)];
		const fremd = welt_bauen();
		const leer = await server(() => fremd);
		for (let i = 0; i < 2; i++) {
			expect(await aendern(anna, { url: leer.url, token: 'x' })).toMatchObject({ status: 409, fehler: expect.stringMatching(/^Das ist ein anderes Paperless/) });
			// Beim zweiten Mal gibt es dort Dokumente mit denselben Nummern.
			while (fremd.dokumente.length < w.dokumente.length) fremd.ablegen({ title: 'Fremd', content: 'fremd' });
		}
		expect([await gefuehrt(), await db.select().from(gesehen)]).toEqual(vorher);
	});

	test('ein einziges fremdes Dokument genügt', async () => {
		const kopie = { ...w, dokumente: w.dokumente.map((d) => ({ ...d })) };
		const { id } = (await gefuehrt()).at(-1)!;
		kopie.dokumente.find((d) => d.id === id)!.added = new Date().toISOString();
		const neu = await server(() => kopie);
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toMatchObject({ status: 409 });
	});

	test('eine ältere Kopie: Was dort fehlt, vergäße Kvit', async () => {
		const [aelteste] = await gefuehrt();
		for (const bis of [aelteste.id, w.dokumente.at(-2)!.id]) {
			const kopie = { ...w, dokumente: w.dokumente.filter((d) => d.id <= bis) };
			const neu = await server(() => kopie);
			expect(await aendern(anna, { url: neu.url, token: 'test' }), String(bis)).toMatchObject({ status: 409, fehler: expect.stringMatching(/^Dort fehlt, was zuletzt dazukam/) });
		}
	});

	test('eine ältere Kopie auch hinter derselben Adresse, etwa nach einer Rücksicherung', async () => {
		w.token = 'frisch';
		w.dokumente.splice(-3);
		expect(await aendern(anna, { token: 'frisch' })).toMatchObject({ status: 409, fehler: expect.stringMatching(/^Dort fehlt/) });
		w.token = 'test';
	});

	test('ein Konto, das zu wenig darf oder nicht alles sieht', async () => {
		expect(await aendern(anna, { token: 'konto-4' })).toMatchObject({ status: 422, fehler: expect.stringMatching(/^„ben“ darf in Paperless nicht alles/) });
		w.konten[1].user_permissions = ['view_uisettings', 'view_document', 'change_document', 'view_correspondent', 'view_documenttype', 'view_tag', 'view_customfield', 'view_user', 'view_paperlesstask'];
		// Annas Lohnabrechnung gibt es dort für Ben nicht. Kvit hielte sie für gelöscht.
		expect(await aendern(anna, { token: 'konto-4' })).toMatchObject({ status: 422, fehler: expect.stringMatching(/^„ben“ sieht dort nicht alles/) });
	});

	test('den bisherigen Token bekommt keine andere Adresse zu sehen', async () => {
		const gesehen: string[] = [];
		const fremd = await gegenstelle((a) => void gesehen.push(String(a.kopf.authorization)));
		offen.push(fremd.zu);
		const ohne_token = { status: 400, fehler: 'Für eine neue Adresse bitte auch den Token eingeben.' };
		expect(await aendern(anna, { url: fremd.url })).toEqual(ohne_token);
		// Auch auf demselben Server: Unter einem anderen Pfad kann etwas anderes wohnen.
		expect(await aendern(anna, { url: `${hier}/paperless` })).toEqual(ohne_token);
		expect(gesehen).toEqual([]);
		expect(await aendern(anna, { url: `${fremd.url}/x`, token: 'neu' })).toEqual({ status: 422, fehler: 'Unter dieser Adresse antwortet kein Paperless.' });
		// Einmal mit dem Pfad, einmal ohne.
		expect(gesehen).toEqual(['Token neu', 'Token neu']);
	});

	test('fällt das neue mitten im Vergleich aus, bleibt es beim alten', async () => {
		const halb = { ...w, stoerung: (weg: string) => (weg.startsWith('/api/documents') ? 500 : undefined) };
		const neu = await server(() => halb);
		expect(await aendern(anna, { url: neu.url, token: 'test' })).toMatchObject({ status: 422, fehler: expect.stringContaining('konnte dort nicht nachsehen') });
	});

	test('Vertipptes', async () => {
		const e = (o: Parameters<typeof aendern>[1]) => aendern(anna, o).then((r) => (r as { fehler: string }).fehler);
		expect(await e({ url: '' })).toContain('Bitte die Adresse von Paperless angeben');
		expect(await e({ url: 'http://anna:geheim@paperless.test' })).toContain('Bitte die Adresse von Paperless angeben');
		expect(await e({ token: 'zwei wörter' })).toContain('Zeichen, die nicht hineingehören');
		expect(await e({ url: 'http://127.0.0.1:1', token: 'x' })).toBe('Unter dieser Adresse antwortet niemand.');
	});

	test('führt Kvit noch kein Dokument, gibt es nichts zu vergleichen', async () => {
		await db.delete(dokument);
		expect(await aendern(anna, { token: 'test' })).toMatchObject({ status: 409, fehler: expect.stringContaining('PAPERLESS_URL') });
	});
});

describe('Danach ändert jemand die Umgebung', () => {
	let neu: string;
	/** Neu gestartet, mit dieser Umgebung. */
	const neustart = (o: Parameters<typeof umgebung_setzen>[0] = {}, url = hier) => {
		umgebung_setzen(o);
		probewelt_unter(url);
		zugang_vergessen();
		return paperless_zugang();
	};
	beforeEach(async () => {
		neu = (await server(() => w)).url;
		w.token = 'aus-der-app';
		expect(await aendern(anna, { url: neu, token: 'aus-der-app', link: 'https://app.example.org' })).toBe('verbunden');
	});
	const app = () => ({ url: neu, schluessel: 'aus-der-app', link: 'https://app.example.org' });

	test('der Token von dort steht nur als Abdruck in der Datenbank', async () => {
		expect((await db.select().from(zugang))[0].umgebung).toEqual({ url: hier, schluessel: expect.stringMatching(/^[0-9a-f]{64}$/), link: LINK });
	});

	test('eine neue Adresse gilt samt allem, was dort daneben steht', async () => {
		expect(await neustart({ PAPERLESS_TOKEN: 'dort' }, 'http://woanders.test')).toEqual({ url: 'http://woanders.test', schluessel: 'dort', link: LINK });
		expect(await neustart({}, 'http://woanders.test')).toEqual({ url: 'http://woanders.test', schluessel: 'test', link: LINK });
	});

	test('ein neuer Token gilt an der Adresse aus der App, nicht an der alten', async () => {
		expect(await neustart({ PAPERLESS_TOKEN: 'dort' })).toEqual({ ...app(), schluessel: 'dort' });
		// War es ein Vertipper, ist nach dem Zurückändern alles wie vorher.
		expect(await neustart()).toEqual(app());
	});

	test('ein neuer Link auch', async () => {
		expect(await neustart({ PAPERLESS_LINK: 'https://dort.example.org' })).toEqual({ ...app(), link: 'https://dort.example.org' });
	});

	test('ging es mit der neuen Umgebung, ist die App überholt, auch wenn dort später wieder das Alte steht', async () => {
		w.token = undefined;
		const dritte = (await server(() => w)).url;
		await neustart({}, dritte);
		await lauf();
		expect(await neustart()).toEqual({ url: hier, schluessel: 'test', link: LINK });
		// Und der neue Token, mit dem es ging, bleibt an der Adresse aus der App.
		expect(await aendern(anna, { url: neu, token: 'aus-der-app' })).toBe('verbunden');
		await neustart({ PAPERLESS_TOKEN: 'dort' });
		await lauf();
		expect(await db.select().from(zugang)).toMatchObject([{ url: neu, schluessel: 'dort', angelegtVon: anna.id }]);
	});

	test('ging es damit nicht, verwirft das nichts', async () => {
		await neustart({}, 'http://127.0.0.1:1');
		await expect(lauf()).rejects.toThrow('Paperless antwortet nicht');
		expect(await neustart()).toEqual(app());
	});

	test('und was danach in der App gesichert wird, gilt wieder', async () => {
		await neustart({ PAPERLESS_TOKEN: 'dort' });
		expect(await aendern(anna, { url: neu, token: 'aus-der-app' })).toBe('verbunden');
		expect(await neustart({ PAPERLESS_TOKEN: 'dort' })).toEqual({ ...app(), link: null });
	});
});

test('wer eine Person löscht, behält die Verbindung, die sie eingerichtet hat', async () => {
	await aendern(anna, { token: 'test' });
	const { benutzer } = await import('#lib/server/db/schema');
	await db.delete(benutzer).where(eq(benutzer.id, anna.id));
	zugang_vergessen();
	expect(await db.select().from(zugang)).toMatchObject([{ url: hier, angelegtVon: null }]);
});

test('der Stand der Verbindung: ein ungültiger Token ist etwas anderes als keine Antwort', () => {
	paperless_stand(false, 'Paperless meldet 401 für /api/documents/: {"detail":"Invalid token."}', 401);
	expect(paperless_stand().abgewiesen).toBe(true);
	expect(paperless_weg()).toBe('Paperless kennt den Token von Kvit nicht mehr.');
	// Ohne `detail` verlangt etwas davor eine Anmeldung. Ein neuer Token hülfe da nicht.
	paperless_stand(false, 'Paperless meldet 401 für /api/documents/: {}', 401);
	expect([paperless_stand().abgewiesen, paperless_weg()]).toEqual([false, 'Paperless antwortet gerade nicht.']);
	paperless_stand(false, 'Paperless antwortet nicht', 0);
	expect(paperless_stand().abgewiesen).toBe(false);
	paperless_stand(true);
	expect(paperless_stand()).toMatchObject({ fehler: null, abgewiesen: false });
});

describe('Lesen und Deuten', () => {
	test('Adressen, wie Leute sie eintippen', () => {
		const url = 'https://paper.example.org';
		expect(adressen_lesen(' paper.example.org/ ')).toEqual([url]);
		expect(adressen_lesen(`${url}/dashboard?x=1#y`)).toEqual([`${url}/dashboard`, url]);
		expect(adressen_lesen('http://nas:8000/paperless/')).toEqual(['http://nas:8000/paperless', 'http://nas:8000']);
		expect(adressen_lesen('nas.example.org/paperless//documents/12/details')).toEqual(['/paperless/documents/12/details', '/paperless/documents/12', '/paperless/documents', '/paperless', ''].map((x) => `https://nas.example.org${x}`));
		for (const falsch of ['', '  ', 'zwei wörter', 'ftp://paper.example.org', 'javascript:alert(1)', 'http://a:b@paper.example.org', 'https://']) expect(adressen_lesen(falsch), falsch).toEqual([]);
		expect([link_lesen('paper.example.org/papier/'), link_lesen(`${url}/dashboard`), link_lesen('')]).toEqual([`${url}/papier`, url, null]);
		expect([selbe_adresse('Paper.Example.org:443/', url), selbe_adresse('http://paper.example.org', url), selbe_adresse('', '')]).toEqual([true, false, false]);
	});

	test('Antworten, die nicht von Paperless kommen oder nicht genügen', () => {
		const url = 'http://paper.example.org';
		const text = (status: number, daten: unknown, ziel?: string) => (befund_deuten(status, daten, url, ziel) as { fehler?: string }).fehler;
		const gut = { user: { username: 'kvit', is_superuser: true }, permissions: [] };
		expect(befund_deuten(200, gut, url)).toEqual({ konto: { username: 'kvit', superuser: true } });
		// Django kennt den Namen nicht, unter dem Kvit fragt. Ein anderer Server mit 400 ist trotzdem kein Paperless.
		expect(befund_deuten(400, '<!doctype html>\n<html lang="en">\n<head>\n  <title>Bad Request (400)</title>\n</head>', 'http://host.docker.internal:8000')).toEqual({ fehler: 'Paperless antwortet, aber nicht unter dem Namen „host.docker.internal“. Trag ihn dort unter PAPERLESS_ALLOWED_HOSTS ein.' });
		expect(text(400, '<center>The plain HTTP request was sent to HTTPS port</center>')).toBe('Unter dieser Adresse antwortet kein Paperless.');
		expect(text(401, { detail: 'Invalid token.' })).toBe('Paperless kennt diesen Token nicht.');
		expect(text(403, { detail: 'You do not have permission' })).toMatch(/^Dieses Konto darf/);
		expect(text(406, { detail: 'Invalid version' })).toContain('3.1 oder neuer');
		expect(text(502, null)).toContain('(502)');
		expect(text(301, null, 'https://paper.example.org/api/ui_settings/')).toContain('leitet weiter nach https://paper.example.org.');
		// Ein anderer Dienst, ein Proxy davor, die Anmeldeseite von Paperless selbst.
		for (const [status, daten, ziel] of [[200, null], [200, { user: {} }], [404, null], [401, null], [403, null], [302, null, '/accounts/login/']] as [number, unknown, string?][]) expect(befund_deuten(status, daten, url, ziel), String(status)).toMatchObject({ kein_paperless: true });
	});
});
