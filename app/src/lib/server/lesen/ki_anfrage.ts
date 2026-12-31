/** Eine Leitung für Belegtext und Bonbilder. Antworten werden bei allen Anbietern am selben Schema geprüft. */
import { KI_NUR_BONS } from '$app/env/private';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { Bild } from './bon';
import { ki_konfig, type Lesekonfig } from './ki_konfig';

export class KiFehler extends Error {
	constructor(message: string, readonly spaeter: boolean, readonly status?: number, /** Fertiger Satz für die Einstellungen. */ readonly grund?: string) {
		super(message);
		this.name = 'KiFehler';
	}
}

export const verbrauch = { anfragen: 0, hinein: 0, heraus: 0 };

/** Warum die letzte Anfrage nicht durchkam, für die Einstellungen. `null`, solange es geht. Eine unbrauchbare Antwort zählt nicht: Die liegt am Dokument. */
export const ki_stoerung = { grund: null as string | null };
function stoerung_merken(f: unknown, eigener: boolean) {
	const status = f instanceof KiFehler ? f.status : f instanceof Anthropic.APIError ? f.status : undefined;
	if (f instanceof KiFehler && f.grund) ki_stoerung.grund = f.grund;
	else if (status === 401 || status === 403) ki_stoerung.grund = 'Der Schlüssel wird nicht angenommen.';
	else if (status === 404) ki_stoerung.grund = 'Das Modell oder die Adresse gibt es dort nicht.';
	else if (status === 400 || status === 402 || status === 429) ki_stoerung.grund = eigener ? 'Dein KI-Server lehnt die Anfrage ab.' : 'Die Anfrage wurde abgelehnt. Vielleicht ist das Guthaben leer.';
	else if (status) ki_stoerung.grund = `Der Anbieter meldet einen Fehler (HTTP ${status}).`;
	else if (f instanceof Anthropic.APIConnectionTimeoutError || (f as Error).name === 'TimeoutError') ki_stoerung.grund = 'Die Antwort dauert zu lange.';
	else if (f instanceof Anthropic.APIConnectionError || f instanceof TypeError) ki_stoerung.grund = 'Dort antwortet niemand.';
	// Es kam eine Antwort, nur keine brauchbare.
	else ki_stoerung.grund = null;
}

type Frage = {
	name: 'dokument' | 'bon';
	anweisung: string;
	text: string;
	bilder?: Bild[];
	nachhaken?: boolean;
	ende?: AbortSignal;
};

const base64 = (b: Bild) => Buffer.from(b.daten).toString('base64');
const daten_url = (b: Bild) => `data:${b.art};base64,${base64(b)}`;

/** Keine Antworten, Fehlermeldungen des Anbieters oder Teile des Dokuments ins Log. */
function fehler(status?: number) {
	if (status === 401 || status === 403) return new KiFehler('Der Schlüssel für die KI wird nicht angenommen.', true, status);
	if (status) return new KiFehler(`Der KI-Anbieter meldet HTTP ${status}.`, status !== 400, status);
	return new KiFehler('Die KI hat keine brauchbare Antwort geliefert.', true);
}

const tokens = z.number().int().nonnegative().optional();
const antwort_openai = z.object({
	status: z.literal('completed'),
	output: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).nullish() })),
	usage: z.object({ input_tokens: tokens, output_tokens: tokens }).optional()
});
const antwort_kompatibel = z.object({
	choices: z.array(z.object({ finish_reason: z.literal('stop'), message: z.object({ content: z.string(), refusal: z.null().optional() }) })).min(1),
	usage: z.object({ prompt_tokens: tokens, completion_tokens: tokens }).optional()
});

async function antwort_lesen(r: Response): Promise<unknown> {
	if (!r.body) throw fehler();
	const teile: Uint8Array[] = [];
	let groesse = 0;
	for await (const teil of r.body) {
		groesse += teil.byteLength;
		if (groesse > 2 * 1024 * 1024) throw fehler();
		teile.push(teil);
	}
	return JSON.parse(Buffer.concat(teile).toString('utf8'));
}

/**
 * Was Kvit einem eigenen Server außer der Frage mitgibt. Nicht jeder versteht alles, und manche lehnen dann ab. Dann geht es mit weniger noch
 * einmal, und wobei es bleibt, merkt sich Kvit. Das Schema steht auch in der Anweisung.
 *
 * `reasoning_effort`: Modelle wie qwen3-vl denken sonst erst minutenlang nach, und ohne Grafikkarte wird eine Rechnung nie fertig.
 */
const zugaben = (format: object) => [{ response_format: { type: 'json_schema', json_schema: format }, reasoning_effort: 'none' }, { response_format: { type: 'json_schema', json_schema: format } }, {}];
let versteht = { wer: '', ab: 0 };

/**
 * Ist der Text länger als der Kontext, wirft Ollama den Anfang weg und antwortet trotzdem, als wäre nichts: Aus einer Rechnung wird ein Brief ohne
 * Betrag. Zu merken ist es nur daran, dass es viel weniger Token zählt. Auf eins kommen sonst höchstens fünf Zeichen. `daneben`: Anweisung und
 * Schema, die zählen mit.
 */
export const abgeschnitten = (text: string, token: number | undefined, daneben = 0): boolean => token !== undefined && token > 0 && text.length > 6000 && (text.length + daneben) / token > 6.5;

async function fragen(k: Lesekonfig, f: Frage, schema: object) {
	const openai = k.anbieter === 'openai';
	const bilder = f.bilder ?? [];
	const format = { name: f.name, strict: true, schema };
	const anweisung = `${f.anweisung}\n\nAntworte nur mit JSON nach diesem Schema:\n${JSON.stringify(schema)}`;
	const signal = AbortSignal.timeout(openai ? 150_000 : 290_000);
	const anfrage = (zugabe: object) => fetch(k.adresse + (openai ? '/responses' : '/chat/completions'), {
		method: 'POST',
		redirect: 'error',
		headers: { 'content-type': 'application/json', ...(k.schluessel ? { authorization: `Bearer ${k.schluessel}` } : {}) },
		signal: f.ende ? AbortSignal.any([signal, f.ende]) : signal,
		body: JSON.stringify(openai ? {
			model: k.modell,
			store: false,
			instructions: f.anweisung,
			input: [{ role: 'user', content: [...bilder.map((b) => ({ type: 'input_image', image_url: daten_url(b) })), { type: 'input_text', text: f.text }] }],
			text: { format: { type: 'json_schema', ...format } },
			max_output_tokens: 16_000
		} : {
			model: k.modell,
			stream: false,
			temperature: 0,
			messages: [
				{ role: 'system', content: anweisung },
				{ role: 'user', content: bilder.length ? [...bilder.map((b) => ({ type: 'image_url', image_url: { url: daten_url(b) } })), { type: 'text', text: f.text }] : f.text }
			],
			...zugabe
		})
	});
	const wer = `${k.adresse} ${k.modell}`;
	const stufen = openai ? [{}] : zugaben(format);
	let stufe = openai || versteht.wer !== wer ? 0 : versteht.ab;
	let r = await anfrage(stufen[stufe]);
	while ([400, 422].includes(r.status) && stufe + 1 < stufen.length) {
		await r.body?.cancel();
		r = await anfrage(stufen[++stufe]);
	}
	// Scheitert es auch so, lag es nicht daran, sondern etwa an einem Bild, das er nicht lesen kann.
	if (r.ok && !openai) versteht = { wer, ab: stufe };
	if (!r.ok) {
		await r.body?.cancel();
		throw fehler(r.status);
	}
	const daten = await antwort_lesen(r);
	verbrauch.anfragen++;
	if (openai) {
		const a = antwort_openai.parse(daten);
		verbrauch.hinein += a.usage?.input_tokens ?? 0;
		verbrauch.heraus += a.usage?.output_tokens ?? 0;
		const teile = a.output.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
		if (!teile.length || teile.some((t) => t.type !== 'output_text' || !t.text)) throw fehler();
		return JSON.parse(teile.map((t) => t.text).join(''));
	}
	const a = antwort_kompatibel.parse(daten);
	verbrauch.hinein += a.usage?.prompt_tokens ?? 0;
	if (!bilder.length && abgeschnitten(f.text, a.usage?.prompt_tokens, anweisung.length)) {
		throw new KiFehler('Der KI-Server hat nur einen Teil des Dokuments gelesen.', false, undefined, 'Dein KI-Server liest lange Dokumente nur zum Teil. Bei Ollama hilft OLLAMA_CONTEXT_LENGTH, siehe Anleitung.');
	}
	verbrauch.heraus += a.usage?.completion_tokens ?? 0;
	return JSON.parse(a.choices[0].message.content);
}

let client: Anthropic | undefined;

export async function anfragen<T extends z.ZodObject>(fund: T, f: Frage): Promise<z.output<T>> {
	const k = ki_konfig(f.name);
	if (!k) throw new KiFehler('Es ist keine KI eingerichtet.', false);
	try {
		const format = zodOutputFormat(fund);
		if (k.anbieter !== 'claude') {
			const roh = await fragen(k, f, format.schema);
			ki_stoerung.grund = null;
			return fund.parse(roh);
		}
		// authToken: null verhindert, dass das SDK einen fremden Token aus der Umgebung nimmt.
		client ??= new Anthropic({ apiKey: k.schluessel, authToken: null, baseURL: k.adresse, timeout: 60_000 });
		const inhalt: Anthropic.ContentBlockParam[] = (f.bilder ?? []).map((b) => ({ type: 'image', source: { type: 'base64', media_type: b.art, data: base64(b) } }));
		inhalt.push({ type: 'text', text: f.text });
		const a = await client.messages.parse({
			model: k.modell,
			max_tokens: f.bilder ? 64_000 : 16_000,
			system: f.anweisung,
			output_config: { effort: f.nachhaken ? 'high' : 'medium', format },
			messages: [{ role: 'user', content: f.bilder ? inhalt : f.text }]
		}, f.bilder ? { timeout: 200_000, maxRetries: 1, signal: f.ende } : undefined);
		verbrauch.anfragen++;
		verbrauch.hinein += a.usage.input_tokens;
		verbrauch.heraus += a.usage.output_tokens;
		ki_stoerung.grund = null;
		if (a.stop_reason !== 'end_turn' || !a.parsed_output) throw new KiFehler('Die KI hat nichts Brauchbares geliefert.', a.stop_reason !== 'refusal');
		return a.parsed_output;
	} catch (g) {
		// Ein Kassenbon ist ein Bild. Versteht die KI keine Bilder, liest sie Dokumente trotzdem.
		if (KI_NUR_BONS || f.name === 'dokument') {
			stoerung_merken(g, k.anbieter === 'kompatibel');
			if (KI_NUR_BONS && !ki_stoerung.grund) ki_stoerung.grund = 'Prüfe, ob das Modell Bilder lesen kann und die Artikel auf dem Bon lesbar sind.';
		}
		if (g instanceof KiFehler) throw g;
		throw fehler(g instanceof Anthropic.APIError ? g.status : undefined);
	}
}
