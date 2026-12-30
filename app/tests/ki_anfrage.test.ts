import { afterEach, describe, expect, test, vi } from 'vitest';
import { bon_lesen } from '#lib/server/lesen/bon';
import { KiFehler, ki_bereit, ki_stoerung, mit_ki, verbrauch } from '#lib/server/lesen/ki';
import { ki_bilden } from '#lib/server/lesen/ki_konfig';
import { pruefen } from '#lib/server/lesen/pruefen';
import { LEER } from '../werkzeuge/probewelt/welt';
import { ki_setzen } from './umgebung';

afterEach(() => {
	ki_setzen();
	vi.unstubAllGlobals();
});

describe('Anbieter für Belege und Kassenbons', () => {
	test('die bisherigen Angaben genügen weiter, aus gilt auch mit Schlüssel', () => {
		const alt = { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: 'http://probe.test' };
		expect(ki_bilden({})).toBeNull();
		expect(ki_bilden(alt)).toEqual({ anbieter: 'claude', modell: 'claude-haiku-5-5', schluessel: 'test', adresse: 'http://probe.test' });
		expect(ki_bilden({ ...alt, KI_MODELL: 'anderes' })?.modell).toBe('anderes');
		expect(ki_bilden({ KI_ANBIETER: 'claude', KI_SCHLUESSEL: 'probe' })?.schluessel).toBe('probe');
		expect(ki_bilden({ ...alt, KI_ANBIETER: 'aus' })).toBeNull();
		ki_setzen('aus');
		expect(ki_bereit()).toBe(false);
	});

	test('kein Schlüssel eines anderen Anbieters, keine versehentliche Adresse', () => {
		const alt = { ANTHROPIC_API_KEY: 'test' };
		expect(() => ki_bilden({ ...alt, KI_ANBIETER: 'openai' })).toThrow(/KI_SCHLUESSEL/);
		expect(() => ki_bilden({ ...alt, KI_ADRESSE: 'http://probe.test' })).toThrow(/KI_ANBIETER/);
		expect(() => ki_bilden({ ...alt, KI_ANBIETER: 'falsch' })).toThrow(/KI_ANBIETER/);
		expect(() => ki_bilden({ ...alt, KI_ANBIETER: 'claude', KI_ADRESSE: 'http://probe.test' })).toThrow(/KI_ADRESSE/);
		for (const KI_ADRESSE of [undefined, 'file:///probe', 'https://probe.test?wert=1', 'http://name@probe.test'])
			expect(() => ki_bilden({ KI_ANBIETER: 'kompatibel', KI_ADRESSE })).toThrow(/KI_ADRESSE/);
		expect(ki_bilden({ ...alt, KI_ANBIETER: 'kompatibel', KI_ADRESSE: 'http://ollama:11434/' })).toEqual({
			anbieter: 'kompatibel', adresse: 'http://ollama:11434/v1', modell: 'qwen3-vl:8b', schluessel: undefined
		});
	});
});

const text = 'Rechnung über insgesamt 53,13 EUR. Bitte überweisen Sie.';
const o = { titel: 'Rechnung', absender: null, art: null, tag: '2026-12-17' };
const fund = { ...LEER, kurz: 'Rechnung', zahlweise: 'ueberweisen', betrag: 88.15, betrag_wortlaut: '88,15 EUR' };
const openai = (antwort: unknown) => Response.json({
	status: 'completed', output: [{ type: 'reasoning', content: null }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(antwort) }] }],
	usage: { input_tokens: 17, output_tokens: 10 }
});
const kompatibel = (antwort: unknown, ende = 'stop') => Response.json({
	choices: [{ finish_reason: ende, message: { content: JSON.stringify(antwort) } }], usage: { prompt_tokens: 14, completion_tokens: 8 }
});
function abfangen(...antworten: Response[]) {
	const anfragen: { url: string; kopf: Headers; inhalt: ReturnType<typeof JSON.parse>; umleitung?: RequestRedirect }[] = [];
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		anfragen.push({ url, kopf: new Headers(init.headers), inhalt: JSON.parse(String(init.body)), umleitung: init.redirect });
		return antworten.shift()!;
	});
	return anfragen;
}

describe('Warum die KI nicht liest, steht in den Einstellungen', () => {
	test.each([[401, /Schlüssel/], [403, /Schlüssel/], [404, /Modell/], [429, /Guthaben/], [503, /HTTP 503/]])('HTTP %i', async (status, satz) => {
		ki_setzen('openai', undefined, 'probe', 'test-openai');
		abfangen(new Response('', { status }), openai(fund));
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toMatch(satz);
		await mit_ki(text, o);
		expect(ki_stoerung.grund).toBeNull();
	});
	test('niemand da, und eine unbrauchbare Antwort ist keine Störung', async () => {
		ki_setzen('openai', undefined, 'probe', 'test-openai');
		vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBe('Dort antwortet niemand.');
		abfangen(openai({ quatsch: true }));
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBeNull();
	});
});

describe('Was keine Störung ist', () => {
	test('ein Kassenbon an ein Modell ohne Bilder, und ein eigener Server hat kein Guthaben', async () => {
		ki_setzen('kompatibel', 'http://ki.example.net/v1', 'probe');
		abfangen(new Response('', { status: 400 }), new Response('', { status: 400 }));
		await expect(bon_lesen([new Uint8Array([255, 216, 255])] as never, 'Bon', [])).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBeNull();
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBe('Dein KI-Server lehnt die Anfrage ab.');
	});
	test('eine leere Antwort nach einem Ausfall: Da ist wieder jemand', async () => {
		ki_setzen('kompatibel', 'http://ki.example.net/v1', 'probe');
		vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBe('Dort antwortet niemand.');
		abfangen(Response.json({ choices: [] }));
		await expect(mit_ki(text, o)).rejects.toBeInstanceOf(KiFehler);
		expect(ki_stoerung.grund).toBeNull();
	});
});

describe('Anfragen ohne Netz', () => {
	test('OpenAI Responses mit Schema und ohne Speicherung, ein erfundener Betrag kommt nicht durch', async () => {
		ki_setzen('openai', undefined, 'probe', 'test-openai');
		const anfragen = abfangen(openai(fund));
		const vorher = verbrauch.hinein;
		const f = await mit_ki(text, o);
		expect(anfragen).toHaveLength(1);
		const [a] = anfragen;
		expect(a.url).toBe('https://api.openai.com/v1/responses');
		expect(a.kopf.get('authorization')).toBe('Bearer test-openai');
		expect(a.umleitung).toBe('error');
		expect(a.inhalt).toMatchObject({ model: 'probe', store: false, text: { format: { strict: true, type: 'json_schema', schema: { additionalProperties: false } } } });
		expect(a.inhalt.input[0].content[0].text).toContain(text);
		expect(verbrauch.hinein - vorher).toBe(17);
		expect(pruefen(f, text, { tag: o.tag, heute: o.tag, gelesenMit: 'ki' })).toMatchObject({ betrag: null, aufgabe: null });
	});

	test('Ollama ohne Schlüssel, wenn nötig ohne response_format, immer mit Prüfung', async () => {
		ki_setzen('kompatibel', 'http://ollama:11434');
		const anfragen = abfangen(new Response(null, { status: 400 }), kompatibel(fund));
		const f = await mit_ki(text, o);
		expect(f.wortlaut.betrag).toBe('88,15 EUR');
		expect(anfragen).toHaveLength(2);
		expect(anfragen[0].url).toBe('http://ollama:11434/v1/chat/completions');
		expect(anfragen[0].kopf.has('authorization')).toBe(false);
		expect(anfragen[0].inhalt.response_format.type).toBe('json_schema');
		expect(anfragen[1].inhalt.response_format).toBeUndefined();
		expect(anfragen[1].inhalt.messages[0].content).toContain('betrag_wortlaut');
	});

	test.each(['kompatibel', 'openai'])('auch das Bild des Bons geht nur an %s', async (anbieter) => {
		ki_setzen(anbieter, anbieter === 'kompatibel' ? 'https://probe.test/api/v1/' : undefined, 'bild', 'probe');
		const bon = { kassenbon: false, laden: null, tag: null, uhrzeit: null, summe: null, waehrung: null, zeilen: [] };
		const anfragen = abfangen(anbieter === 'kompatibel' ? kompatibel(bon) : openai(bon));
		expect(await bon_lesen([{ art: 'image/png', daten: Uint8Array.of(1, 2, 3) }], 'Beleg', ['Milch'])).toBeNull();
		expect(anfragen).toHaveLength(1);
		const [a] = anfragen;
		expect(a.kopf.get('authorization')).toBe('Bearer probe');
		const url = 'data:image/png;base64,AQID';
		if (anbieter === 'kompatibel') {
			expect(a.url).toBe('https://probe.test/api/v1/chat/completions');
			expect(a.inhalt.messages[1].content[0]).toEqual({ type: 'image_url', image_url: { url } });
		} else expect(a.inhalt.input[0].content[0]).toEqual({ type: 'input_image', image_url: url });
	});

	test('defekte oder abgebrochene Antworten werden verworfen, ohne den Inhalt weiterzugeben', async () => {
		ki_setzen('kompatibel', 'http://probe.test');
		const anfragen = abfangen(kompatibel({ kurz: text }), kompatibel(fund, 'length'), new Response(text, { status: 503 }));
		for (let i = 0; i < 3; i++) {
			const fehler = await mit_ki(text, o).catch((f) => f);
			expect(fehler).toBeInstanceOf(KiFehler);
			expect(fehler.message).not.toContain(text);
		}
		expect(anfragen).toHaveLength(3);
	});
});
