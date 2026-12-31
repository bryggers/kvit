import { afterEach, expect, test, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { bonhinweis } from '#lib/klopfen';
import { einmalig, erstmals, vorbereiten } from '#lib/server/erster_start';
import { bonquelle, empfaenger, ki_bilden } from '#lib/server/lesen/ki_konfig';
import { nur_lesen } from '#lib/server/lesemodus';
import { paperless_zugang, zugang_vergessen } from '#lib/server/zugang';
import { load as rahmen } from '../src/routes/+layout.server';
import { leeren, person } from './hilfe';
import { probewelt_unter, umgebung_setzen } from './umgebung';
import { welt_bauen, welt_starten } from '../werkzeuge/probewelt/welt';

afterEach(() => {
	vi.unstubAllEnvs();
	probewelt_unter('http://127.0.0.1:1');
	umgebung_setzen();
});

test.each([
	{ lesen: true, pfad: '' },
	{ lesen: false, pfad: '' },
	{ lesen: true, pfad: '/dashboard/?ansicht=neu#oben' }
])('Einmal verbinden über „$pfad“, beim Neustart bleibt Nur lesen = $lesen', async ({ lesen, pfad }) => {
	await leeren();
	const ordner = await mkdtemp(tmpdir() + '/kvit-');
	const datei = ordner + '/link';
	const welt = welt_bauen();
	welt.token = 'test';
	welt.konten[0].is_superuser = true;
	const { server, url } = await welt_starten(() => welt);
	try {
		const start = vi.fn();
		vi.stubEnv('ORIGIN', 'https://kvit.example.net');
		probewelt_unter('');
		umgebung_setzen({ PAPERLESS_TOKEN: '' });
		await vorbereiten(start, datei);
		expect(start).not.toHaveBeenCalled();
		expect(einmalig()).toBe(true);
		expect((await stat(datei)).mode & 0o777).toBe(0o600);
		const link = new URL(await readFile(datei, 'utf8'));
		expect(link.pathname).toBe('/einrichten');
		const code = link.hash.slice(1);
		await expect(erstmals(code, '', 'test', lesen)).rejects.toMatchObject({ status: 400 });
		expect(einmalig()).toBe(true);
		await erstmals(code, url + pfad, 'test', lesen);
		expect(einmalig()).toBe(false);
		expect(start).toHaveBeenCalledOnce();
		await expect(stat(datei)).rejects.toMatchObject({ code: 'ENOENT' });
		zugang_vergessen();
		await vorbereiten(start, datei);
		expect(start).toHaveBeenCalledTimes(2);
		expect(nur_lesen()).toBe(lesen);
		const anna = await person('anna');
		const seite = () => rahmen({ locals: { benutzer: anna }, depends: () => {}, cookies: { get: () => undefined } } as never);
		expect(await seite()).toMatchObject({ nur_lesen: lesen });
		expect((await paperless_zugang()).url).toBe(url);
		vi.stubEnv('PAPERLESS_NUR_LESEN', 'aus');
		expect(nur_lesen()).toBe(false);
		expect(await seite()).toMatchObject({ nur_lesen: false });
	} finally {
		server.closeAllConnections();
		server.close();
		await rm(ordner, { recursive: true });
	}
});

test('Vollständige Umgebung startet direkt, ein fehlender Zugang bei vorhandenem Konto stoppt', async () => {
	await leeren();
	const start = vi.fn();
	await vorbereiten(start);
	expect(start).toHaveBeenCalledOnce();
	await person('anna');
	probewelt_unter('');
	await expect(vorbereiten(start)).rejects.toThrow('zusammen setzen');
	umgebung_setzen({ PAPERLESS_TOKEN: '' });
	await expect(vorbereiten(start)).rejects.toThrow('bereits Daten');
	expect(start).toHaveBeenCalledOnce();
});

test('Hinweis folgt der Wahl, auch wenn ein alter Claude-Schlüssel gesetzt bleibt', () => {
	const alt = { ANTHROPIC_API_KEY: 'test' };
	expect(empfaenger(ki_bilden(alt))).toBe('Claude');
	expect(empfaenger(ki_bilden({ ...alt, KI_ANBIETER: 'aus' }))).toBeNull();
	umgebung_setzen({ BONERKENNUNG: 'paperless' });
	expect(bonquelle()).toBe('Paperless');
	umgebung_setzen({ BONERKENNUNG: 'aus' });
	expect(bonquelle()).toBe('Aus');
	for (const [wahl, name] of [['openai', 'OpenAI'], ['kompatibel', 'Eigener Server']]) {
		const ki = empfaenger(ki_bilden({ ...alt, KI_ANBIETER: wahl, KI_SCHLUESSEL: 'test', KI_ADRESSE: wahl === 'kompatibel' ? 'http://modell' : undefined }));
		expect(ki).toBe(name);
		expect(bonhinweis(ki!)).toContain('Bonbild, den Titel und die Lebensmittelnamen');
	}
});
