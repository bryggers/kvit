/**
 * Der Zugang zu Paperless-ngx, die einzige Stelle, die dort anfragt.
 *
 * Gelesen wird über die normale Schnittstelle (Fassung 10). Geändert wird
 * nur gezielt: ein Tag weg oder dazu, einzelne Zusatzfelder, einzelne
 * Angaben. So überschreibt Kvit nichts, was die KI von Paperless oder ein
 * Mensch im selben Moment ändert.
 *
 * Mit PAPERLESS_NUR_LESEN=an bleibt jede Änderung aus und steht nur im Log.
 */
import { FELD_BETRAG, FELD_ERLEDIGT, FELD_FAELLIG, PAPERLESS_NUR_LESEN } from '$app/env/private';
import { paperless_zugang, type Zugang } from './zugang';

export class PaperlessFehler extends Error {
	constructor(
		message: string,
		/** HTTP-Status, 0 = gar keine Antwort. */
		readonly status: number
	) {
		super(message);
		this.name = 'PaperlessFehler';
	}
}

export type PlDokument = {
	id: number;
	title: string;
	correspondent: number | null;
	document_type: number | null;
	/** Belegdatum, JJJJ-MM-TT. */
	created: string;
	added: string;
	modified: string;
	tags: number[];
	owner: number | null;
	original_file_name: string | null;
	page_count: number | null;
	custom_fields: { field: number; value: unknown }[];
	content?: string;
};

const ZU_ALT = 'Dieses Paperless ist zu alt: Kvit braucht Paperless-ngx 3.1 oder neuer.';

type Seite<T> = { count: number; next: string | null; results: T[] };
type Suche = Record<string, string | number | boolean | undefined>;

const ANGABEN = 'id,title,correspondent,document_type,created,added,modified,tags,owner,original_file_name,page_count,custom_fields';

/** Mit `an` nicht an das verbundene Paperless, sondern an eins, das es erst werden soll. */
async function ruf(pfad: string, init: RequestInit = {}, ms = 15_000, an?: Zugang): Promise<Response> {
	const { url, schluessel } = an ?? (await paperless_zugang());
	let antwort: Response;
	try {
		antwort = await fetch(`${url}${pfad}`, {
			...init,
			headers: { accept: 'application/json; version=10', authorization: `Token ${schluessel}`, ...init.headers },
			signal: AbortSignal.timeout(ms)
		});
	} catch (f) {
		throw new PaperlessFehler(`Paperless antwortet nicht: ${(f as Error).message}`, 0);
	}
	// Die Schnittstelle in Fassung 10 kennt erst Paperless 3.
	if (antwort.status === 406) throw new PaperlessFehler(ZU_ALT, 406);
	if (!antwort.ok) {
		const text = (await antwort.text().catch(() => '')).slice(0, 200);
		throw new PaperlessFehler(`Paperless meldet ${antwort.status} für ${pfad.split('?')[0]}: ${text}`, antwort.status);
	}
	return antwort;
}

async function holen<T>(pfad: string, suche: Suche = {}, an?: Zugang): Promise<T> {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(suche)) if (v !== undefined && v !== '') p.set(k, String(v));
	return (await ruf(`${pfad}${p.size ? `?${p}` : ''}`, {}, 15_000, an)).json() as Promise<T>;
}

async function senden(methode: 'POST' | 'PATCH', pfad: string, inhalt: unknown): Promise<unknown> {
	if (PAPERLESS_NUR_LESEN) {
		console.log(`[paperless] nur lesen, nicht geändert: ${methode} ${pfad} ${JSON.stringify(inhalt).slice(0, 160)}`);
		return null;
	}
	const r = await ruf(pfad, { method: methode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(inhalt) }, 30_000);
	return r.json().catch(() => null);
}

/* ------------------------------------------------------------------ */
/* Stammdaten                                                          */
/* ------------------------------------------------------------------ */

export type Stammdaten = {
	absender: Map<number, string>;
	arten: Map<number, string>;
	/** Wie viele Dokumente ein Typ hat. */
	arten_zahl: Map<number, number>;
	/** ID des Eingangs-Tags, etwa „Inbox“. */
	eingang: number | null;
	/** Zusatzfelder nach Namen, mit ihrer Art in Paperless (`monetary`, `date`, …). */
	felder: Map<string, { id: number; art: string }>;
	/** Konten in Paperless: ID → Benutzername. */
	konten: Map<number, string>;
	/** Wer davon Superuser ist. */
	superuser: string[];
};

let stamm: { am: number; daten: Stammdaten } | undefined;
const STAMM_MS = 5 * 60_000;
/** Antwortet Paperless nicht, gelten die alten so lange weiter, ehe Kvit es wieder versucht. */
const STAMM_NOCHMAL_MS = 30_000;
/** Was auch frisch geholt keinen Namen hat, etwa weil das Konto es nicht sehen darf. Sonst fragte jedes Dokument damit jede Minute alles neu ab. */
const namenlos = new Set<string>();

async function alle<T>(pfad: string, suche: Suche = {}, an?: Zugang): Promise<T[]> {
	const aus: T[] = [];
	for (let page = 1; page <= 50; page++) {
		const s = await holen<Seite<T>>(pfad, { ...suche, page, page_size: 250 }, an);
		aus.push(...s.results);
		if (!s.next) break;
	}
	return aus;
}

/** Mit `frisch` in jedem Fall neu. Sonst gelten die alten weiter, wenn Paperless gerade nicht antwortet. */
export async function stammdaten(frisch = false): Promise<Stammdaten> {
	if (frisch || !stamm) return stammdaten_holen();
	const alt = stamm;
	if (Date.now() - alt.am < STAMM_MS) return alt.daten;
	namenlos.clear();
	return stammdaten_holen().catch(() => {
		alt.am = Date.now() - STAMM_MS + STAMM_NOCHMAL_MS;
		return alt.daten;
	});
}

async function stammdaten_holen(): Promise<Stammdaten> {
	type N = { id: number; name: string };
	const [absender, arten, tags, felder, konten] = await Promise.all([
		alle<N>('/api/correspondents/'),
		alle<N & { document_count?: number }>('/api/document_types/'),
		alle<N & { is_inbox_tag: boolean }>('/api/tags/'),
		alle<N & { data_type: string }>('/api/custom_fields/'),
		alle<PlKonto>('/api/users/')
	]);
	const daten: Stammdaten = {
		absender: new Map(absender.map((x) => [x.id, x.name])),
		arten: new Map(arten.map((x) => [x.id, x.name])),
		arten_zahl: new Map(arten.map((x) => [x.id, x.document_count ?? 1])),
		eingang: tags.find((t) => t.is_inbox_tag)?.id ?? null,
		felder: new Map(felder.map((x) => [x.name, { id: x.id, art: x.data_type }])),
		konten: new Map(konten.map((x) => [x.id, x.username])),
		superuser: konten.filter((x) => x.is_superuser && x.is_active !== false).map((x) => x.username).sort()
	};
	stamm = { am: Date.now(), daten };
	return daten;
}

export type PlKonto = { id: number; username: string; first_name?: string; last_name?: string; is_active?: boolean; is_superuser?: boolean; user_permissions?: string[]; inherited_permissions?: string[] };
/** Alle Konten mit Namen und Rechten, frisch geholt. */
export const konten_liste = () => alle<PlKonto>('/api/users/');

/** So heißt ein Typ, den es gibt, dessen Namen das Konto von Kvit in Paperless aber nicht lesen darf. */
export const UNBEKANNTER_TYP = 'Unbekannter Typ';
/** Der Dokumenttyp beim Namen. Leer nur, wenn wirklich keiner gesetzt ist. */
export const art_von = (d: Pick<PlDokument, 'document_type'>, s: Pick<Stammdaten, 'arten'>): string | null => (d.document_type ? (s.arten.get(d.document_type) ?? UNBEKANNTER_TYP) : null);

type Nummern = Pick<PlDokument, 'correspondent' | 'document_type' | 'owner'>;
/** Die Stammdaten samt den Namen für diese Dokumente. Fehlt einer, etwa der eines eben angelegten Absenders, holt Kvit sie einmal neu. */
export async function stammdaten_fuer(dokumente: Nummern[]): Promise<Stammdaten> {
	const fremd = (s: Stammdaten) =>
		dokumente.flatMap((d) => [
			...(d.correspondent && !s.absender.has(d.correspondent) ? [`a${d.correspondent}`] : []),
			...(d.document_type && !s.arten.has(d.document_type) ? [`t${d.document_type}`] : []),
			...(d.owner && !s.konten.has(d.owner) ? [`k${d.owner}`] : [])
		]);
	const da = await stammdaten();
	if (fremd(da).every((x) => namenlos.has(x))) return da;
	const neu = await stammdaten(true);
	for (const x of fremd(neu)) namenlos.add(x);
	return neu;
}

/** Name zu einer ID. */
export async function namen(d: Nummern) {
	const s = await stammdaten_fuer([d]);
	return {
		absender: (d.correspondent && s.absender.get(d.correspondent)) || null,
		art: art_von(d, s),
		// Ein Besitzer, den Kvit nicht kennt, sperrt: lieber niemand als alle.
		besitzer: d.owner ? (s.konten.get(d.owner) ?? `konto-${d.owner}`) : null
	};
}

export async function absender_anlegen(name: string): Promise<number | null> {
	const r = (await senden('POST', '/api/correspondents/', { name, owner: null })) as { id: number } | null;
	await stammdaten(true);
	return r?.id ?? null;
}

/* ------------------------------------------------------------------ */
/* Prüfen, ehe es gilt (einrichten.ts)                                 */
/* ------------------------------------------------------------------ */

/** Was das Konto von Kvit mindestens dürfen muss. Ein Superuser darf alles. */
const NOETIG = ['view_document', 'view_correspondent', 'view_documenttype', 'view_tag', 'view_customfield', 'view_user', 'view_paperlesstask', ...(PAPERLESS_NUR_LESEN ? [] : ['change_document'])];

/** `kein_paperless`: Dort antwortet etwas anderes. */
export type Befund = { konto: { username: string; superuser: boolean } } | { fehler: string; kein_paperless?: true };

const zu_wenig = (wer: string): Befund => ({ fehler: `${wer} darf in Paperless nicht alles, was Kvit braucht. Am einfachsten ist der Token eines Superusers.` });

/** Was eine Antwort auf /api/ui_settings/ heißt. `ziel`: wohin sie weiterleitet. */
export function befund_deuten(status: number, daten: unknown, url: string, ziel: string | null = null): Befund {
	const d = (daten && typeof daten === 'object' ? daten : {}) as { detail?: unknown; user?: { username?: string; is_superuser?: boolean }; permissions?: string[] };
	if (status === 406) return { fehler: ZU_ALT };
	// Ohne `detail` weist nicht Paperless ab, sondern etwas davor.
	if (status === 401 && d.detail) return { fehler: 'Paperless kennt diesen Token nicht.' };
	if (status === 403 && d.detail) return zu_wenig('Dieses Konto');
	if (status >= 500) return { fehler: `Unter dieser Adresse kommt nur ein Fehler (${status}).` };
	if (status >= 300 && status < 400 && ziel && URL.canParse(ziel, url)) {
		const { origin } = new URL(ziel, url);
		if (origin !== new URL(url).origin) return { fehler: `Diese Adresse leitet weiter nach ${origin}. Kvit braucht die Adresse von Paperless selbst.` };
	}
	if (status !== 200 || !d.user?.username || !Array.isArray(d.permissions)) return { fehler: 'Unter dieser Adresse antwortet kein Paperless.', kein_paperless: true };
	const { username, is_superuser: superuser = false } = d.user;
	if (!superuser && !NOETIG.every((r) => d.permissions!.includes(r))) return zu_wenig(`„${username}“`);
	return { konto: { username, superuser } };
}

/** Antwortet dort ein Paperless, und genügt der Token? Umleitungen folgt es nicht, der Token bleibt beim Ziel. */
export async function pruefen(z: Zugang): Promise<Befund> {
	try {
		const r = await fetch(`${z.url}/api/ui_settings/`, {
			headers: { accept: 'application/json; version=10', authorization: `Token ${z.schluessel}` },
			redirect: 'manual',
			signal: AbortSignal.timeout(8000)
		});
		return befund_deuten(r.status, await r.json().catch(() => null), z.url, r.headers.get('location'));
	} catch {
		return { fehler: 'Unter dieser Adresse antwortet niemand.' };
	}
}

/* ------------------------------------------------------------------ */
/* Dokumente lesen                                                     */
/* ------------------------------------------------------------------ */

/**
 * Alles, was nach `id` oder seit `ab` dazugekommen ist, das Älteste zuerst.
 * Beides, weil Nummern nicht der Reihe nach sichtbar werden: Lesen in
 * Paperless zwei zugleich ein, ist die höhere manchmal zuerst fertig.
 */
export async function dokumente_nach(id: number, ab: Date): Promise<PlDokument[]> {
	const aus = new Map<number, PlDokument>();
	const neu = (d: PlDokument) => d.id > id || new Date(d.added) >= ab;
	for (let page = 1; page <= 40; page++) {
		const s = await holen<Seite<PlDokument>>('/api/documents/', { ordering: '-added', page, page_size: 50, fields: ANGABEN });
		for (const d of s.results) if (neu(d)) aus.set(d.id, d);
		if (!s.next || s.results.length === 0 || s.results.some((d) => !neu(d))) break;
	}
	return [...aus.values()].sort((a, b) => a.id - b.id);
}

export async function hoechste_id(): Promise<number> {
	const s = await holen<Seite<{ id: number }>>('/api/documents/', { ordering: '-added', page_size: 25, fields: 'id' });
	return Math.max(0, ...s.results.map((d) => d.id));
}

/** Was in Paperless im Posteingang liegt. */
export async function im_eingang(an?: Zugang): Promise<PlDokument[]> {
	return alle<PlDokument>('/api/documents/', { is_in_inbox: true, ordering: '-added', fields: ANGABEN }, an);
}

/** So viele Nummern passen gut in eine Adresse, und die Antwort ist immer eine einzige Seite. */
const PORTION = 100;

export async function mehrere(ids: number[], an?: Zugang): Promise<PlDokument[]> {
	const aus: PlDokument[] = [];
	for (let i = 0; i < ids.length; i += PORTION) {
		const teil = ids.slice(i, i + PORTION);
		aus.push(...(await holen<Seite<PlDokument>>('/api/documents/', { id__in: teil.join(','), page_size: teil.length, fields: ANGABEN }, an)).results);
	}
	return aus;
}

/** Antwortet Paperless überhaupt? Trennt „dieses eine Dokument klemmt“ von „alles ist weg“. */
export const erreichbar = () => hoechste_id().then(() => true, () => false);

/** Ein Dokument mit Text. `null`, wenn es das nicht (mehr) gibt. */
export async function eines(id: number): Promise<PlDokument | null> {
	try {
		return await holen<PlDokument>(`/api/documents/${id}/`, { fields: `${ANGABEN},content` });
	} catch (f) {
		if (f instanceof PaperlessFehler && f.status === 404) return null;
		throw f;
	}
}

/** Frühere Belege desselben Absenders mit Text, die jüngsten zuerst. */
export async function vom_selben_absender(d: PlDokument, zahl = 15): Promise<PlDokument[]> {
	if (!d.correspondent) return [];
	const s = await holen<Seite<PlDokument>>('/api/documents/', {
		correspondent__id: d.correspondent,
		ordering: '-created',
		page_size: zahl,
		fields: 'id,title,created,content'
	});
	return s.results.filter((x) => x.id !== d.id);
}

export type Ablageseite = { zahl: number; weiter: boolean; dokumente: PlDokument[] };

/** Der Bestand, seitenweise. Mit `suche` die Volltextsuche von Paperless, die besten Treffer zuerst. `meins` sagt, ob ein Konto der Person gehört, die fragt. */
export async function ablage(o: { seite: number; je?: number; suche?: string; art?: number[]; meins: (konto: string) => boolean }): Promise<Ablageseite> {
	// Was jemand anderem gehört, bleibt draußen.
	const fremde = [...(await stammdaten()).konten].filter(([, name]) => !o.meins(name)).map(([id]) => id);
	const s = await holen<Seite<PlDokument>>('/api/documents/', {
		page: o.seite,
		page_size: o.je ?? 50,
		fields: ANGABEN,
		query: o.suche || undefined,
		ordering: o.suche ? undefined : '-created',
		document_type__id__in: o.art?.length ? o.art.join(',') : undefined,
		owner__id__none: fremde.length ? fremde.join(',') : undefined
	});
	// Ein Konto, das es seit eben gibt, kennt Kvit oben noch nicht. Auch dessen Dokumente gehen niemand anderen etwas an.
	const { konten } = await stammdaten();
	return { zahl: s.count, weiter: !!s.next, dokumente: s.results.filter((d) => d.owner === null || (konten.has(d.owner) && o.meins(konten.get(d.owner)!))) };
}

/* ------------------------------------------------------------------ */
/* Aufgaben von Paperless                                              */
/* ------------------------------------------------------------------ */

type PlAufgabe = {
	task_type: string;
	trigger_source: string;
	status: string;
	input_data?: { document_id?: number } | null;
	result_data?: { document_id?: number } | null;
	related_document_ids?: number[];
};

const zu_dokument = (a: PlAufgabe) => a.result_data?.document_id ?? a.input_data?.document_id ?? a.related_document_ids?.[0];

/** Woher die Dokumente seit `ab` kamen. Was fehlt, hat Paperless nicht als Aufgabe geführt. */
export async function quellen(ab: Date): Promise<Map<number, 'mail' | 'scan'>> {
	const aus = new Map<number, 'mail' | 'scan'>();
	const aufgaben = await alle<PlAufgabe>('/api/tasks/', { task_type: 'consume_file', status: 'success', date_created_after: ab.toISOString() });
	for (const a of aufgaben) {
		const id = zu_dokument(a);
		if (!id) continue;
		if (a.trigger_source === 'folder_consume') aus.set(id, 'scan');
		else if (a.trigger_source === 'email_consume') aus.set(id, 'mail');
	}
	return aus;
}

/** Für welche Dokumente die KI von Paperless noch einen Titel sucht. */
export async function ki_arbeitet_an(): Promise<Set<number>> {
	const listen = await Promise.all(
		['pending', 'started'].map((status) => alle<PlAufgabe>('/api/tasks/', { task_type: 'apply_ai_suggestions', status }))
	);
	return new Set(listen.flat().map(zu_dokument).filter((x) => x !== undefined));
}

/** Liest Paperless gerade noch etwas ein? Dann kommt vom Stapel im Scanner vielleicht noch mehr. */
export async function liest_noch_ein(): Promise<boolean> {
	const s = await Promise.all(
		['pending', 'started'].map((status) =>
			holen<Seite<PlAufgabe>>('/api/tasks/', { task_type: 'consume_file', trigger_source: 'folder_consume', status, page_size: 1 })
		)
	);
	return s.some((x) => x.count > 0);
}

/* ------------------------------------------------------------------ */
/* Dateien                                                             */
/* ------------------------------------------------------------------ */

export type Datei = { daten: Uint8Array; art: string };

const datei = async (pfad: string): Promise<Datei> => {
	const r = await ruf(pfad, { headers: { accept: '*/*' } }, 30_000);
	return { daten: new Uint8Array(await r.arrayBuffer()), art: r.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream' };
};

/** Die durchsuchbare Fassung, wenn es eine gibt, sonst das Original. */
export const vorschau = (id: number) => datei(`/api/documents/${id}/preview/`);
export const miniatur = (id: number) => datei(`/api/documents/${id}/thumb/`);

/** Adresse des Dokuments in Paperless, für den Browser. */
export async function link(id: number): Promise<string> {
	const z = await paperless_zugang();
	return `${z.link ?? z.url}/documents/${id}/details`;
}

/* ------------------------------------------------------------------ */
/* Ändern                                                              */
/* ------------------------------------------------------------------ */

const sammel = (methode: string, ids: number[], parameters: Record<string, unknown>) =>
	senden('POST', '/api/documents/bulk_edit/', { documents: ids, method: methode, parameters });

/** Nimmt das Eingangs-Tag weg (gesehen) oder setzt es wieder, für viele in einem Aufruf. `false`, wenn Kvit dort nichts ändern darf. */
export async function eingang_setzen(ids: number[], drin: boolean): Promise<boolean> {
	const { eingang } = await stammdaten();
	if (eingang === null || ids.length === 0) return true;
	await sammel(drin ? 'add_tag' : 'remove_tag', ids, { tag: eingang });
	return !PAPERLESS_NUR_LESEN;
}

/** Die Felder, die Kvit in Paperless führt. Wie sie heißen, sagt die Umgebung; fehlt eins, legt Kvit es beim ersten Schreiben an. */
const FELD_ART = { betrag: 'monetary', faellig: 'date', erledigt: 'date' } as const;
export type Feld = keyof typeof FELD_ART;
/** Leer = dieses Feld führt Kvit nicht. */
const feld_name = (feld: Feld): string | undefined => ({ betrag: FELD_BETRAG, faellig: FELD_FAELLIG, erledigt: FELD_ERLEDIGT })[feld];

/** Die Nummer des Felds in Paperless, wenn es dort eins mit diesem Namen und der richtigen Art gibt. */
export function feld_nummer(s: Pick<Stammdaten, 'felder'>, feld: Feld): number | undefined {
	const f = s.felder.get(feld_name(feld) ?? '');
	return f?.art === FELD_ART[feld] ? f.id : undefined;
}

/** Schon gemeldet, dass ein Feld nicht passt. Sonst stünde es bei jedem Beleg wieder im Log. */
const unpassend = new Set<string>();

async function feld_id(feld: Feld): Promise<number | null> {
	const name = feld_name(feld);
	if (!name) return null;
	const nummer = async (frisch = false) => {
		const s = await stammdaten(frisch);
		const art = s.felder.get(name)?.art;
		if (art && art !== FELD_ART[feld]) {
			// Ein zweites mit diesem Namen nimmt Paperless nicht an, und was jemand für etwas anderes benutzt, fasst Kvit nicht an.
			if (!unpassend.has(name)) console.warn(`[felder] „${name}“ ist in Paperless kein ${feld === 'betrag' ? 'Geldbetrag' : 'Datum'}, sondern „${art}“. Kvit trägt dort nichts ein.`);
			unpassend.add(name);
			return null;
		}
		return feld_nummer(s, feld);
	};
	const da = await nummer();
	if (da !== undefined) return da;
	const frisch = await nummer(true);
	if (frisch !== undefined) return frisch;
	// Zwei zugleich, oder jemand legte es eben selbst an: Ein zweites mit demselben Namen lehnt Paperless ab.
	const neu = await senden('POST', '/api/custom_fields/', { name, data_type: FELD_ART[feld] }).then(
		() => nummer(true),
		async (f) => (await nummer(true)) ?? Promise.reject(f)
	);
	return neu ?? null;
}

/** Setzt einzelne Zusatzfelder; `null` nimmt eins weg. Andere Felder bleiben, wie sie sind. */
export async function felder_setzen(id: number, werte: Partial<Record<Feld, string | null>>): Promise<void> {
	const dazu: Record<number, string> = {};
	const weg: number[] = [];
	for (const [feld, wert] of Object.entries(werte) as [Feld, string | null][]) {
		const fid = await feld_id(feld);
		if (fid === null) continue;
		if (wert === null) weg.push(fid);
		else dazu[fid] = wert;
	}
	if (Object.keys(dazu).length === 0 && weg.length === 0) return;
	await sammel('modify_custom_fields', [id], { add_custom_fields: dazu, remove_custom_fields: weg });
}

/** Titel, Absender, Art oder Datum berichtigen. */
export async function berichtigen(
	id: number,
	werte: { title?: string; correspondent?: number | null; document_type?: number | null; created?: string }
): Promise<void> {
	await senden('PATCH', `/api/documents/${id}/`, werte);
}
