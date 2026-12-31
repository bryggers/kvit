/**
 * Der Zugang zu Paperless-ngx, die einzige Stelle, die dort anfragt.
 *
 * Gelesen wird über die normale Schnittstelle (Fassung 10). Geändert wird
 * nur gezielt: ein Tag weg oder dazu, einzelne Zusatzfelder, einzelne
 * Angaben. Alles andere bleibt, wie es die KI von Paperless oder ein Mensch
 * dort gesetzt hat. Wo Paperless nur eine ganze Liste annimmt, liest Kvit sie
 * unmittelbar davor (`allein`).
 *
 * Mit PAPERLESS_NUR_LESEN=an bleibt jede Änderung aus und steht nur im Log.
 */
import { FELD_BETRAG, FELD_ERLEDIGT, FELD_FAELLIG } from '$app/env/private';
import { nur_lesen } from './lesemodus';
import { keine_antwort, woran } from './woran';
import { paperless_zugang, zugang_nummer, type Zugang } from './zugang';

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
			...(url === process.env.PAPERLESS_INTERN && { redirect: 'error' }),
			headers: { accept: 'application/json; version=10', authorization: `Token ${schluessel}`, ...init.headers },
			signal: AbortSignal.timeout(ms)
		});
	} catch (f) {
		throw new PaperlessFehler(`Paperless antwortet nicht: ${woran(f)}`, 0);
	}
	// Die Schnittstelle in Fassung 10 kennt erst Paperless 3.
	if (antwort.status === 406) throw new PaperlessFehler(ZU_ALT, 406);
	if (!antwort.ok) {
		const text = (await antwort.text().catch(() => '')).slice(0, 200);
		throw new PaperlessFehler(`Paperless meldet ${antwort.status} für ${pfad.split('?')[0]}: ${text}`, antwort.status);
	}
	return antwort;
}

/** Startet Paperless gerade neu, bricht die Antwort manchmal mittendrin ab. Auch dann antwortet es nicht. */
const abgebrochen = (f: unknown): never => {
	throw new PaperlessFehler(`Paperless antwortet unvollständig: ${(f as Error).message}`, 0);
};
const lesen = <T>(r: Response): Promise<T> => r.json().catch(abgebrochen);

async function holen<T>(pfad: string, suche: Suche = {}, an?: Zugang): Promise<T> {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(suche)) if (v !== undefined && v !== '') p.set(k, String(v));
	return lesen<T>(await ruf(`${pfad}${p.size ? `?${p}` : ''}`, {}, 15_000, an));
}

async function senden(methode: 'POST' | 'PATCH' | 'DELETE', pfad: string, inhalt?: unknown, an?: Zugang): Promise<unknown> {
	if (nur_lesen()) {
		console.log(`[paperless] nur lesen, nicht geändert: ${methode} ${pfad} ${JSON.stringify(inhalt ?? null).slice(0, 160)}`);
		return null;
	}
	const r = await ruf(pfad, { method: methode, headers: { 'content-type': 'application/json' }, ...(inhalt === undefined ? {} : { body: JSON.stringify(inhalt) }) }, 30_000, an);
	return r.json().catch(() => null);
}

/* ------------------------------------------------------------------ */
/* Stammdaten                                                          */
/* ------------------------------------------------------------------ */

export type Stammdaten = {
	absender: Map<number, string>;
	arten: Map<number, string>;
	/** ID des Eingangs-Tags, etwa „Inbox“. */
	eingang: number | null;
	/** Alle übrigen Tags. In Kvit heißen sie Themen. */
	themen: Map<number, string>;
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
		alle<N>('/api/document_types/'),
		alle<N & { is_inbox_tag: boolean }>('/api/tags/'),
		alle<N & { data_type: string }>('/api/custom_fields/'),
		alle<PlKonto>('/api/users/')
	]);
	const daten: Stammdaten = {
		absender: new Map(absender.map((x) => [x.id, x.name])),
		arten: new Map(arten.map((x) => [x.id, x.name])),
		eingang: tags.find((t) => t.is_inbox_tag)?.id ?? null,
		themen: new Map(tags.filter((t) => !t.is_inbox_tag).map((t) => [t.id, t.name])),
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

type Nummern = Pick<PlDokument, 'correspondent' | 'document_type' | 'owner'> & Partial<Pick<PlDokument, 'tags'>>;
/** Die Stammdaten samt den Namen für diese Dokumente. Fehlt einer, etwa der eines eben angelegten Absenders, holt Kvit sie einmal neu. */
export async function stammdaten_fuer(dokumente: Nummern[]): Promise<Stammdaten> {
	const fremd = (s: Stammdaten) =>
		dokumente.flatMap((d) => [
			...(d.correspondent && !s.absender.has(d.correspondent) ? [`a${d.correspondent}`] : []),
			...(d.document_type && !s.arten.has(d.document_type) ? [`t${d.document_type}`] : []),
			...(d.owner && !s.konten.has(d.owner) ? [`k${d.owner}`] : []),
			// Das erste Eingangs-Tag kann seit dem Start dazugekommen sein. Sonst gilt der Brief beim nächsten Abgleich wieder als neu.
			...(s.eingang === null && d.tags ? d.tags.filter((id) => !s.themen.has(id)).map((id) => `m${id}`) : [])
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

/** `null` nur, wenn Kvit nichts ändern darf. */
async function anlegen(pfad: string, name: string, wo: (s: Stammdaten) => Map<number, string>): Promise<number | null> {
	const r = (await senden('POST', pfad, { name, owner: null })) as { id: number } | null;
	const s = await stammdaten(true);
	if (nur_lesen()) return null;
	// Brach nur die Antwort ab, gibt es ihn trotzdem. Ohne Nummer nähme die Änderung danach den bisherigen weg.
	const id = r?.id ?? [...wo(s)].find(([, n]) => n === name)?.[0];
	if (id === undefined) throw new PaperlessFehler(`Paperless antwortet unvollständig: „${pfad}“ ohne Nummer`, 0);
	return id;
}
export const absender_anlegen = (name: string) => anlegen('/api/correspondents/', name, (s) => s.absender);

/* ------------------------------------------------------------------ */
/* Prüfen, ehe es gilt (einrichten.ts)                                 */
/* ------------------------------------------------------------------ */

/** Was das Konto von Kvit mindestens dürfen muss. Ein Superuser darf alles. */
const noetig = (lesen: boolean) => ['view_document', 'view_correspondent', 'view_documenttype', 'view_tag', 'view_customfield', 'view_user', 'view_paperlesstask', ...(lesen ? [] : ['change_document'])];

/** `kein_paperless`: Dort antwortet etwas anderes. `gestoert`: gerade niemand. */
export type Befund = { konto: { username: string; superuser: boolean } } | { fehler: string; kein_paperless?: true; gestoert?: true };

const zu_wenig = (wer: string, fehlt: string[]): Befund => ({ fehler: `${wer} darf in Paperless nicht alles, was Kvit braucht. Gib dem Konto unter „Benutzer & Gruppen“ diese Rechte: ${fehlt.join(', ')}.` });

/** Was eine Antwort auf /api/ui_settings/ heißt, `daten` als Objekt oder, wenn es keins ist, als Text. `ziel`: wohin sie weiterleitet. */
export function befund_deuten(status: number, daten: unknown, url: string, ziel: string | null = null, lesen = nur_lesen()): Befund {
	const d = (daten && typeof daten === 'object' ? daten : {}) as { detail?: unknown; user?: { username?: string; is_superuser?: boolean }; permissions?: string[] };
	if (status === 406) return { fehler: ZU_ALT };
	// Ohne `detail` weist nicht Paperless ab, sondern etwas davor.
	if (status === 401 && d.detail) return { fehler: 'Paperless kennt diesen Token nicht.' };
	if (status === 403 && d.detail) return zu_wenig('Dieses Konto', ['view_uisettings']);
	// So lehnt Django einen Namen ab, den es nicht kennt. Mit PAPERLESS_URL gilt nur noch deren Name, und Kvit fragt meist unter einem anderen.
	if (status === 400 && typeof daten === 'string' && daten.includes('Bad Request (400)')) {
		return { fehler: `Paperless antwortet, aber nicht unter dem Namen „${new URL(url).hostname}“. Trag ihn dort unter PAPERLESS_ALLOWED_HOSTS ein.` };
	}
	if (status >= 500) return { fehler: `Unter dieser Adresse kommt nur ein Fehler (${status}).`, gestoert: true };
	if (status >= 300 && status < 400 && ziel && URL.canParse(ziel, url)) {
		const { origin } = new URL(ziel, url);
		if (origin !== new URL(url).origin) return { fehler: `Diese Adresse leitet weiter nach ${origin}. Kvit braucht die Adresse von Paperless selbst.` };
	}
	if (status !== 200 || !d.user?.username || !Array.isArray(d.permissions)) return { fehler: 'Unter dieser Adresse antwortet kein Paperless.', kein_paperless: true };
	const { username, is_superuser: superuser = false } = d.user;
	const fehlt = noetig(lesen).filter((r) => !d.permissions!.includes(r));
	if (!superuser && fehlt.length) return zu_wenig(`„${username}“`, fehlt);
	return { konto: { username, superuser } };
}

const als_json = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

/** Antwortet dort ein Paperless, und genügt der Token? Umleitungen folgt es nicht, der Token bleibt beim Ziel. */
export async function pruefen(z: Zugang, lesen = nur_lesen()): Promise<Befund> {
	try {
		const r = await fetch(`${z.url}/api/ui_settings/`, {
			headers: { accept: 'application/json; version=10', authorization: `Token ${z.schluessel}` },
			redirect: 'manual',
			signal: AbortSignal.timeout(8000)
		});
		const text = await r.text().catch(() => '');
		return befund_deuten(r.status, als_json(text) ?? text, z.url, r.headers.get('location'), lesen);
	} catch (f) {
		console.warn(`[paperless] ${z.url} nicht erreichbar:`, woran(f));
		return { fehler: keine_antwort(f), gestoert: true };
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

/** Frühere Belege desselben Absenders mit Text, die jüngsten zuerst, auch die von anderen. Was davon jemand sehen darf, entscheidet, wer es zeigt. */
export async function vom_selben_absender(d: PlDokument, zahl = 15): Promise<PlDokument[]> {
	if (!d.correspondent) return [];
	const s = await holen<Seite<PlDokument>>('/api/documents/', {
		correspondent__id: d.correspondent,
		ordering: '-created',
		page_size: zahl,
		fields: 'id,title,created,added,owner,content'
	});
	return s.results.filter((x) => x.id !== d.id);
}

/* ------------------------------------------------------------------ */
/* Der ganze Bestand (register.ts, suche.ts)                           */
/* ------------------------------------------------------------------ */

const KURZ = 'id,title,correspondent,document_type,created,modified,tags,owner,page_count,custom_fields';
export type PlKurz = Omit<PlDokument, 'added' | 'original_file_name' | 'content'>;
/** Ein Jahrzehnt Post auf einmal: Eine Seite davon kostet Paperless kaum mehr als eine mit fünfzig. */
const KURZ_JE = 1000;

/** Von jedem Dokument die Angaben, ohne Text. Nach der Nummer: Kommt unterwegs eins dazu, rutscht keins über den Rand einer Seite. */
export async function alle_kurz(): Promise<PlKurz[]> {
	const aus = new Map<number, PlKurz>();
	for (let page = 1; ; page++) {
		const s = await holen<Seite<PlKurz>>('/api/documents/', { ordering: 'id', page, page_size: KURZ_JE, fields: KURZ });
		for (const d of s.results) aus.set(d.id, d);
		if (!s.next || s.results.length === 0) return [...aus.values()];
	}
}

/** Was sich zuletzt geändert hat, das Jüngste zuerst, und wie viele Dokumente es insgesamt sind. */
export async function zuletzt_geaendert(zahl = 50): Promise<{ zahl: number; dokumente: PlKurz[] }> {
	const s = await holen<Seite<PlKurz>>('/api/documents/', { ordering: '-modified', page_size: zahl, fields: KURZ });
	return { zahl: s.count, dokumente: s.results };
}

/** Eins davon, nachdem Kvit es geändert hat. `null`, wenn es das nicht mehr gibt. */
export async function eins_kurz(id: number): Promise<PlKurz | null> {
	const s = await holen<Seite<PlKurz>>('/api/documents/', { id__in: id, page_size: 1, fields: KURZ });
	return s.results[0] ?? null;
}

/**
 * Die Nummern aller Dokumente, in deren Titel oder Text `wort` steht, auch
 * mitten in einem längeren („schornstein“ im „Schornsteinfeger“).
 *
 * Fassung 9 der Schnittstelle nennt sie alle zusammen. Fassung 10 tut das
 * nicht mehr, dort kommt jede in einer eigenen Zeile, und Paperless schreibt zu
 * jeder auch noch die Fundstelle heraus: zehnmal so langsam, aber dasselbe.
 */
export async function mit_wort(wort: string): Promise<number[]> {
	const kurz = await ruf(`/api/documents/?${new URLSearchParams({ text: wort, page_size: '1', fields: 'id' })}`, { headers: { accept: 'application/json; version=9' } }).then(
		(r) => lesen<{ all?: number[] }>(r),
		(f) => {
			if (f instanceof PaperlessFehler && f.status === 406) return null;
			throw f;
		}
	);
	if (Array.isArray(kurz?.all)) return kurz.all;
	return (await holen<Seite<{ id: number }>>('/api/documents/', { text: wort, page_size: 100_000, fields: 'id' })).results.map((d) => d.id);
}

/** Der Text dieser Dokumente, um darin die Fundstelle zu zeigen. */
export async function texte(ids: number[]): Promise<Map<number, string>> {
	if (ids.length === 0) return new Map();
	const s = await holen<Seite<{ id: number; content?: string }>>('/api/documents/', { id__in: ids.join(','), page_size: ids.length, fields: 'id,content' });
	return new Map(s.results.map((d) => [d.id, d.content ?? '']));
}

/* ------------------------------------------------------------------ */
/* Aufgaben von Paperless                                              */
/* ------------------------------------------------------------------ */

type PlAufgabe = {
	task_type: string;
	trigger_source: string;
	status: string;
	input_data?: { document_id?: number } | null;
	result_data?: { document_id?: number; duplicate_of?: number; duplicate_in_trash?: boolean } | null;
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
	const aufgaben = (status: string) => alle<PlAufgabe>('/api/tasks/', { task_type: 'apply_ai_suggestions', status });
	// Nacheinander, das Wartende zuerst: Beginnt eine dazwischen, steht sie in beiden Listen. Zugleich gefragt, fehlte sie vielleicht in beiden.
	const wartend = await aufgaben('pending');
	return new Set([...wartend, ...(await aufgaben('started'))].map(zu_dokument).filter((x) => x !== undefined));
}

/** Was vor einer Sekunde noch nicht begonnen hatte, ist jetzt noch nicht fertig: So schnell ist keine KI. */
const KI_MS = 1000;
/** Schreibt die KI von Paperless vielleicht gleich in dieses Dokument? Für den Augenblick davor. Das erste Mal fragt es immer, bei vielen hintereinander gilt eine Antwort eine Sekunde. */
export function ki_wache(): (id: number) => Promise<boolean> {
	let zuletzt: { am: number; an: Promise<Set<number>> } | undefined;
	return async (id) => {
		if (!zuletzt || Date.now() - zuletzt.am >= KI_MS) zuletzt = { am: Date.now(), an: ki_arbeitet_an() };
		return (await zuletzt.an).has(id);
	};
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
	return { daten: new Uint8Array(await r.arrayBuffer().catch(abgebrochen)), art: r.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream' };
};

export const original_antwort = (id: number) => ruf(`/api/documents/${id}/download/?original=true`, { headers: { accept: '*/*' }, redirect: 'error' }, 30_000);

/** In der durchsuchbaren Kopie können die Anlagen einer E-Rechnung fehlen.
 * Nur für die automatische Suche, keine beliebig großen Dateien vorab laden. */
export async function original(id: number): Promise<Uint8Array | null> {
	let r: Response;
	try {
		r = await original_antwort(id);
	} catch (f) {
		const status = f instanceof PaperlessFehler ? f.status : 0;
		// Fehlt der Zugriff aufs Original, bleibt die bisherige Einordnung.
		if (status === 403 || status === 404) return null;
		throw new PaperlessFehler('Das Original konnte nicht geladen werden.', status);
	}
	const grenze = 32 * 1024 * 1024;
	if (Number(r.headers.get('content-length')) > grenze || !r.body) {
		await r.body?.cancel();
		return null;
	}
	const teile: Uint8Array[] = [];
	let groesse = 0;
	for await (const teil of r.body) {
		groesse += teil.byteLength;
		if (groesse > grenze) return null;
		teile.push(teil);
	}
	// pdf.js übernimmt den Puffer. Er darf keine anderen Daten mit umfassen.
	const daten = new Uint8Array(groesse);
	let ab = 0;
	for (const teil of teile) {
		daten.set(teil, ab);
		ab += teil.byteLength;
	}
	return daten;
}

/** Die durchsuchbare Fassung, wenn es eine gibt, sonst das Original. */
export const vorschau = (id: number) => datei(`/api/documents/${id}/preview/`);
export const miniatur = (id: number) => datei(`/api/documents/${id}/thumb/`);

/* Eine lokale Portfreigabe gilt nur am Gerät selbst. Hinter einem Proxy
 * oder ohne Freigabe öffnet Kvit das Original über die eigene Anmeldung. */
export async function link(id: number, kvit?: URL): Promise<string | null> {
	const z = await paperless_zugang();
	const pfad = `/documents/${id}/details`;
	if (z.link || z.url !== process.env.PAPERLESS_INTERN) return (z.link ?? z.url) + pfad;

	const port = Number(process.env.PAPERLESS_LOKALER_PORT);
	if (!Number.isInteger(port) || port < 1 || port > 65535 || kvit?.protocol !== 'http:') return null;
	const host = kvit.hostname;
	if (!host.endsWith('.local') && !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)[0-9.]+$/.test(host)) return null;
	return `http://${host}:${port}${pfad}`;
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
	return !nur_lesen();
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

/** Steht an diesem Dokument schon „Erledigt am“? Das trägt Kvit ein, und es bleibt dort, auch wenn das Dokument in Paperless im Papierkorb war und zurückkommt. */
export async function schon_erledigt(d: Pick<PlDokument, 'custom_fields'>): Promise<string | null> {
	const nummer = feld_nummer(await stammdaten(), 'erledigt');
	const wert = nummer === undefined ? null : d.custom_fields.find((f) => f.field === nummer)?.value;
	return typeof wert === 'string' && /^\d{4}-\d\d-\d\d$/.test(wert) ? wert : null;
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

/** Titel, Absender, Art, Datum oder Besitzer berichtigen. */
export async function berichtigen(
	id: number,
	werte: { title?: string; correspondent?: number | null; document_type?: number | null; created?: string; owner?: number | null }
): Promise<void> {
	await senden('PATCH', `/api/documents/${id}/`, werte);
}

const nacheinander = new Map<number, Promise<unknown>>();
/** Wer erst liest und dann die ganze Liste schickt, ist an einem Dokument immer allein (bearbeiten.ts). Sonst ginge verloren, was jemand anders dazwischen dazutat. */
export function allein<T>(id: number, tun: () => Promise<T>): Promise<T> {
	const p = (nacheinander.get(id) ?? Promise.resolve()).then(tun, tun);
	nacheinander.set(id, p);
	const fertig = () => void (nacheinander.get(id) === p && nacheinander.delete(id));
	p.then(fertig, fertig);
	return p;
}
/** Läuft gerade so eine Änderung? */
export const wird_geaendert = (id: number): boolean => nacheinander.has(id);

/**
 * Einzelne Themen dazu oder weg. Paperless nimmt dafür nur die ganze Liste an,
 * die übrigen Tags liest Kvit deshalb unmittelbar davor frisch, auch den
 * Posteingang. Nur der Weg für viele auf einmal (`bulk_edit`) ändert einzelne,
 * aber er wartet dort hinter der KI, und so lange stünde hier noch das Alte.
 * Solange die KI an dem Dokument arbeitet, lässt Kvit es in Ruhe (bearbeiten.ts).
 *
 * `im_eingang`: Was Kvit zuletzt am Posteingang geändert hat, steht dort vielleicht
 * noch in der Warteschlange. Die Liste von eben trüge sonst zurück, was gerade
 * jemand abgehakt hat.
 */
export async function themen_aendern(id: number, dazu: number[], weg: number[], im_eingang: () => boolean | undefined): Promise<void> {
	const { eingang } = await stammdaten();
	const d = await eins_kurz(id);
	if (!d) throw new PaperlessFehler('Dieses Dokument gibt es nicht mehr.', 404);
	const wie_gewollt = (tags: number[]) => {
		const drin = im_eingang();
		if (eingang === null || drin === undefined || drin === tags.includes(eingang)) return tags;
		return drin ? [...tags, eingang] : tags.filter((t) => t !== eingang);
	};
	const tags = wie_gewollt([...new Set([...d.tags, ...dazu])].filter((t) => !weg.includes(t)));
	if (tags.length === d.tags.length && tags.every((t) => d.tags.includes(t))) return;
	await senden('PATCH', `/api/documents/${id}/`, { tags });
	// Hakte es jemand genau in diesem Augenblick ab, gilt das und nicht die Liste, die schon unterwegs war.
	if (wie_gewollt(tags) !== tags) await eingang_setzen([id], im_eingang()!);
}

/**
 * Den Betrag eines Dokuments, das Kvit nicht selbst führt, gleich und nicht erst
 * hinter der Warteschlange von Paperless (`felder_setzen`). Die übrigen
 * Zusatzfelder liest Kvit dafür unmittelbar davor frisch. `null` nimmt ihn weg.
 */
export async function betrag_setzen(id: number, wert: string | null): Promise<void> {
	const feld = await feld_id('betrag');
	if (feld === null) return;
	const d = await eins_kurz(id);
	if (!d) throw new PaperlessFehler('Dieses Dokument gibt es nicht mehr.', 404);
	const andere = d.custom_fields.filter((f) => f.field !== feld);
	await senden('PATCH', `/api/documents/${id}/`, { custom_fields: wert === null ? andere : [...andere, { field: feld, value: wert }] });
}
/** Ob es dort eins gibt oder Kvit es anlegen kann. Nicht, wenn es abgeschaltet ist oder der Name schon für etwas anderes steht. */
export const hat_betragsfeld = async (): Promise<boolean> => (await feld_id('betrag')) !== null;

export const thema_anlegen = (name: string) => anlegen('/api/tags/', name, (s) => s.themen);

/** In den Papierkorb von Paperless. Dort liegt es noch dreißig Tage, wenn dort nichts anderes eingestellt ist. */
export const in_den_papierkorb = (id: number, an: Zugang) => senden('DELETE', `/api/documents/${id}/`, undefined, an);

/* ------------------------------------------------------------------ */
/* Hinzufügen                                                          */
/* ------------------------------------------------------------------ */

/** Gibt Paperless eine Datei zum Einlesen. Liefert die Nummer der Aufgabe, `null`, wenn Kvit nur lesen darf. */
export async function hochladen(name: string, daten: Uint8Array, art: string): Promise<string | null> {
	if (nur_lesen()) {
		console.log(`[paperless] nur lesen, nicht hochgeladen: ${daten.byteLength} Bytes`);
		return null;
	}
	const form = new FormData();
	form.set('document', new Blob([daten as BlobPart], { type: art }), name);
	return lesen<string>(await ruf('/api/documents/post_document/', { method: 'POST', body: form }, 60_000));
}

/** `anders`: Paperless ist fertig, aber nicht mit einem Dokument daraus, etwa weil es einen Stapel an Trennblättern aufteilt. */
export type Aufgabe = { stand: 'laeuft' | 'gescheitert' | 'anders' } | { stand: 'fertig'; dokument: number } | { stand: 'doppelt'; dokument: number; im_papierkorb: boolean };

/** Was aus einer Datei wurde. Kennt Paperless die Aufgabe nicht, hat sie noch niemand angefangen. */
export async function aufgabe(nummer: string): Promise<Aufgabe> {
	const [a] = (await holen<Seite<PlAufgabe & { task_id: string }>>('/api/tasks/', { task_id: nummer, page_size: 1 })).results;
	if (!a || a.task_id !== nummer || !['success', 'failure', 'revoked'].includes(a.status)) return { stand: 'laeuft' };
	if (a.result_data?.duplicate_of) return { stand: 'doppelt', dokument: a.result_data.duplicate_of, im_papierkorb: a.result_data.duplicate_in_trash === true };
	if (a.status !== 'success') return { stand: 'gescheitert' };
	const dokument = zu_dokument(a);
	return dokument ? { stand: 'fertig', dokument } : { stand: 'anders' };
}

/** `darf`: ob es dort dieses Recht hat, etwa `delete_document`. */
export type EigenesKonto = { id: number; name: string; darf: (recht: string) => boolean };
let eigenes: { nummer: number; am: number; konto: EigenesKonto } | undefined;
/** Rechte kann jemand dort ändern, während Kvit läuft. */
const EIGENES_MS = 60_000;
/** Das Konto in Paperless, dessen Token Kvit benutzt. Soll Kvit nur lesen, darf es auch nur das. */
export async function eigenes_konto(): Promise<EigenesKonto> {
	const nummer = zugang_nummer();
	if (eigenes?.nummer !== nummer || Date.now() - eigenes.am >= EIGENES_MS) {
		const { user, permissions } = await holen<{ user: { id: number; username: string; is_superuser?: boolean }; permissions: string[] }>('/api/ui_settings/');
		const rechte = new Set(permissions);
		eigenes = { nummer, am: Date.now(), konto: { id: user.id, name: user.username, darf: (r) => (user.is_superuser === true || rechte.has(r)) && !(nur_lesen() && !r.startsWith('view_')) } };
	}
	return eigenes.konto;
}
/** Für die Tests: Das nächste Mal neu fragen. */
export const eigenes_vergessen = () => void (eigenes = undefined);
