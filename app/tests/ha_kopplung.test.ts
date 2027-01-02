import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handle } from '../src/hooks.server';
import { POST } from '../src/routes/api/v1/home-assistant/+server';
import { actions } from '../src/routes/home-assistant/+page.server';
import { superuser_merken } from '#lib/server/einrichten';
import type { Person } from '#lib/server/dokumente';
import { integration } from '#lib/server/ha_integration';
import { kopplung, serveradresse } from '#lib/server/ha_kopplung';
import { ha_aendern, ha_einstellung, ha_freigabe } from '#lib/server/homeassistant';
import { paperless_zugang, zugang_sichern } from '#lib/server/zugang';
import type { Welt } from '../werkzeuge/probewelt/welt';
import { leeren, person, welt_an, welt_aus } from './hilfe';

const app = 'kvit';
const url = new URL('https://haus.test/api/v1/home-assistant');
const post = (body: object) => new Request(url, {
	method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app, ...body })
});
const start = () => post({ action: 'start' });
const abholen = (device_code: string) => post({ action: 'redeem', device_code });
const api = (request: Request) => handle({ event: { url, request, route: { id: url.pathname }, locals: {} } as never, resolve: POST as never });

afterEach(() => vi.useRealTimers());

describe('Kvit mit Home Assistant verbinden', () => {
	let anna: Person, welt: Welt;
	let zeit = Date.now();
	beforeEach(async () => {
		// Jeder Test beginnt außerhalb des Zeitfensters für die vorherigen Anfragen.
		vi.useFakeTimers({ toFake: ['Date'] });
		zeit += 300_001;
		vi.setSystemTime(zeit);
		await leeren();
		welt = await welt_an();
		welt.konten[0].is_superuser = true;
		anna = await person('anna');
		await superuser_merken(true);
	});
	afterAll(welt_aus);

	async function anmelden() {
		const r = await api(start());
		expect(r.status).toBe(200);
		expect(r.headers.get('cache-control')).toBe('no-store');
		const { user_code, device_code, expires_in } = await r.json();
		expect(user_code).toMatch(/^[0-9]{6}$/);
		expect(expires_in).toBe(300);
		const a = integration.ansehen(user_code)!;
		expect(a).toEqual({ zahl: user_code, id: expect.any(String) });
		const waehlen = (wer: Person | undefined, wahl = 'ja', betraege = '') => {
			const request = new Request('https://haus.test/home-assistant', { method: 'POST', body: new URLSearchParams({ ...a, wahl, betraege }) });
			return actions.default({ request, locals: { benutzer: wer } } as never);
		};
		return { waehlen, holen: () => api(abholen(device_code)) };
	}

	it('nur die Kopplung ist ohne Anmeldung erreichbar und nur per POST', async () => {
		expect((await api(new Request(url))).status).toBe(401);
		expect((await api(post({ app: 'andere', action: 'start' }))).status).toBe(400);
		expect((await api(new Request(url, { method: 'POST', body: 'action=start' }))).status).toBe(415);
	});

	it('nur ein Abruf erhält nach der Bestätigung den Schlüssel, anfangs ohne Beträge', async () => {
		const a = await anmelden();
		expect((await a.holen()).status).toBe(202);
		expect(await a.waehlen(anna)).toEqual({ erlaubt: true });
		expect(await a.waehlen(anna)).toMatchObject({ status: 410 });
		expect(await ha_einstellung()).toBeNull();
		const antworten = await Promise.all([a.holen(), a.holen()]);
		expect(antworten.map((r) => r.status).sort()).toEqual([200, 410]);
		const r = antworten.find((r) => r.ok)!;
		expect(r.headers.get('cache-control')).toBe('no-store');
		const { api_key } = await r.json();
		expect(await ha_freigabe(api_key)).toMatchObject({ betraege: false });
	});

	it('nur der Schalter in Kvit gibt beim Koppeln Summen frei', async () => {
		const a = await anmelden();
		await a.waehlen(anna, 'ja', 'on');
		const { api_key } = await (await a.holen()).json();
		expect(await ha_freigabe(api_key)).toMatchObject({ betraege: true });
	});

	it('eine Anforderung von Home Assistant gibt keine Summen frei', async () => {
		const { user_code, device_code } = await (await api(post({ action: 'start', betraege: true }))).json();
		const a = integration.ansehen(user_code)!;
		integration.entscheiden(a.id, a.zahl, anna.id);
		const { api_key } = await (await api(post({ action: 'redeem', device_code, betraege: true }))).json();
		expect(await ha_freigabe(api_key)).toMatchObject({ betraege: false });
	});

	it('ohne Anmeldung oder ohne Superuser-Rechte kann niemand eine Anfrage bestätigen', async () => {
		const a = await anmelden();
		expect(await a.waehlen(undefined)).toMatchObject({ status: 401 });
		expect(await a.waehlen(await person('ben'))).toMatchObject({ status: 403 });
		expect((await a.holen()).status).toBe(202);
	});

	it('eine frühere Superuser-Rolle reicht beim Bestätigen nicht aus', async () => {
		const a = await anmelden();
		welt.konten[0].is_superuser = false;
		expect(await a.waehlen(anna)).toMatchObject({ status: 403 });
		expect((await a.holen()).status).toBe(202);
	});

	it('eine Ablehnung lässt sich nicht mit einer zweiten Bestätigung übergehen', async () => {
		const a = await anmelden();
		expect(await a.waehlen(anna, 'nein')).toEqual({ erlaubt: false });
		expect(await a.waehlen(anna)).toMatchObject({ status: 410 });
		expect((await a.holen()).status).toBe(410);
	});

	it('eine bestehende Freigabe bleibt auch bei zwei gleichzeitigen Einrichtungen erhalten', async () => {
		const a = await anmelden();
		await a.waehlen(anna);
		const { schluessel } = await ha_aendern('anlegen', '', true);
		expect((await a.holen()).status).toBe(409);
		expect(await ha_freigabe(schluessel!)).toMatchObject({ betraege: true });
	});

	it('ein Widerruf beendet auch noch nicht abgeholte Zusagen', async () => {
		const a = await anmelden();
		await a.waehlen(anna);
		await ha_aendern('anlegen', '', false);
		await ha_aendern('trennen', (await ha_einstellung())!.id, false);
		expect((await a.holen()).status).toBe(410);
		expect(await ha_einstellung()).toBeNull();
	});

	it('eine Zusage gilt nach einer Änderung der Paperless-Verbindung nicht mehr', async () => {
		const a = await anmelden();
		await a.waehlen(anna);
		await zugang_sichern(await paperless_zugang(), anna.id);
		expect((await a.holen()).status).toBe(410);
		expect(await ha_einstellung()).toBeNull();
	});

	it('eine Änderung der Paperless-Verbindung während der Rechteprüfung beendet die Zusage', async () => {
		const a = await anmelden();
		await a.waehlen(anna);
		welt.unterwegs = async (weg) => {
			if (!weg.startsWith('/api/users/')) return;
			welt.unterwegs = undefined;
			await zugang_sichern(await paperless_zugang(), anna.id);
		};
		expect((await a.holen()).status).toBe(409);
		expect(await ha_einstellung()).toBeNull();
	});

	it('wer inzwischen kein Superuser mehr ist, kann auch keinen Zugriff mehr erteilen', async () => {
		const a = await anmelden();
		await a.waehlen(anna);
		welt.konten[0].is_superuser = false;
		expect((await a.holen()).status).toBe(409);
		expect(await ha_einstellung()).toBeNull();
	});

	it('ohne Antwort von Paperless kann niemand die Freigabe bestätigen oder abholen', async () => {
		const a = await anmelden();
		welt.gestoert = true;
		expect(await a.waehlen(anna)).toMatchObject({ status: 503 });
		welt.gestoert = false;
		await a.waehlen(anna);
		welt.gestoert = true;
		expect((await a.holen()).status).toBe(409);
		expect(await ha_einstellung()).toBeNull();
	});
});

const probe = () => kopplung(app, async () => null, () => '');
async function beginnen(k: ReturnType<typeof probe>) {
	const { user_code, device_code } = await (await k.anfrage(start())).json();
	return { ...k.ansehen(user_code)!, code: device_code as string };
}

it('die Zahl allein gibt keinen Zugriff und zwei Anfragen lassen sich nicht vertauschen', async () => {
	const k = probe();
	const a = await beginnen(k);
	const b = await beginnen(k);
	expect(k.entscheiden(a.id, b.zahl, 'anna')).toBe(false);
	expect((await k.anfrage(abholen(a.zahl))).status).toBe(400);
	expect((await k.anfrage(abholen('f'.repeat(64)))).status).toBe(410);
	expect((await k.anfrage(abholen(a.code))).status).toBe(202);
});

it('nach fünf Minuten verfallen offene und schon erlaubte Anfragen', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const k = probe();
	const a = await beginnen(k);
	const b = await beginnen(k);
	k.entscheiden(a.id, a.zahl, 'anna');
	vi.setSystemTime(Date.now() + 300_000);
	expect(k.entscheiden(b.id, b.zahl, 'anna')).toBe(false);
	expect((await k.anfrage(abholen(a.code))).status).toBe(410);
});

it('zu viele Anfragen sperren nur neue Starts und geben den Platz wieder frei', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const k = probe();
	const a = await beginnen(k);
	for (let i = 1; i < 10; i++) await k.anfrage(start());
	expect((await k.anfrage(start())).status).toBe(429);
	expect((await k.anfrage(abholen(a.code))).status).toBe(202);
	vi.setSystemTime(Date.now() + 60_000);
	expect((await k.anfrage(start())).status).toBe(200);
});

it.each(['127.0.0.1', '127.0.0.2', 'localhost', 'haus.localhost', '[::1]', '0.0.0.0'])('schlägt %s nicht für einen anderen Rechner vor', (host) => {
	expect(serveradresse(new URL(`http://${host}:3100`))).toBeNull();
});

it('schlägt nur die Basisadresse mit Port vor, ohne Pfad und Zahl', () => {
	expect(serveradresse(new URL('https://haus.example.net:3100/home-assistant?code=123456'))).toBe('https://haus.example.net:3100');
});
