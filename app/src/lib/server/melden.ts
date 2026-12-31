/**
 * Wer wann welche Mitteilung bekommt.
 *
 * - **Neu:** eine je Dokument, an alle, die „Alles“ eingestellt haben.
 *   Ist etwas zu tun, geht sie an jede Person, die das Dokument sehen darf.
 *   Was schon abgehakt ist, ehe sie hinausgeht, braucht keine mehr.
 * - **Erledigt:** Hakt eine Person etwas ab, erfahren es die anderen. Die
 *   Mitteilung trägt dieselbe Marke wie die erste und ersetzt sie: Aus
 *   „Bitte überweisen“ wird „Anna hat überwiesen“.
 * - **Erinnerung:** drei Tage vor der Frist (eine Überweisung braucht einen
 *   Bankarbeitstag, und dazwischen kann ein Wochenende liegen; über Feiertage
 *   entsprechend früher, und dann steht da, bis wann), am Tag davor und einmal,
 *   wenn sie vorbei ist. Ohne Frist einmal nach zehn Tagen.
 *
 * Mehr nicht. Zu demselben Vorgang gibt es höchstens eine Mitteilung auf
 * dem Schirm.
 */
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or } from 'drizzle-orm';
import { bitte_ansehen, status_satz } from '#lib/dokument';
import { sachen } from '#lib/styr';
import { stunde_jetzt, tag_schluessel } from '#lib/zeit';
import { betrag_zeigen, worum } from './ablage';
import { am_wochenende, bankarbeitstag_davor, feiertag_davor } from './bankarbeitstag';
import { bon_marken, einzuraeumen, type Bonmarke } from './bons';
import { db } from './db';
import { benutzer, dokument, type Dokument } from './db/schema';
import { darf_sehen, eines, gueltige, ist_mahnung, ist_offen, SCHON_ABGEHAKT, vorhanden, vorname, zahlen, type Person } from './dokumente';
import { tage_dazu, tage_zwischen } from './lesen/text';
import { liest_noch_ein } from './paperless';
import { im_papierkorb, papierkorb_nummern } from './papierkorb';
import { an_person, type Mitteilung } from './push';

const MINUTE = 60_000;
/** So viele auf einmal kommen einzeln, darüber gibt es eine für alle. */
export const EINZELN = 5;
/** Ein Stapel im Scanner gilt als fertig, wenn so lange nichts mehr kam. */
export const STAPEL_RUHE_MS = 4 * MINUTE;
/** Länger wartet niemand auf den Rest: Stürzt Paperless beim Einlesen ab, steht seine Aufgabe für immer auf „läuft“. */
export const STAPEL_HOECHSTENS_MS = 30 * MINUTE;
/** So lange lässt sich ein Haken zurücknehmen, ehe es die anderen erfahren. */
export const BEDENKZEIT_MS = 12_000;

/** Rechnungen ohne Frist sollen nicht für immer liegen bleiben. */
export const OHNE_FRIST_TAGE = 10;

export const marke = (id: number) => `dokument-${id}`;

const kopf = (d: Dokument, laden?: string | null) => {
	const name = d.absender ?? laden ?? d.empfaenger ?? 'Neues Dokument';
	const b = betrag_zeigen(d);
	return b ? `${name}: ${b}` : name;
};

/** Dass ein Einkauf bezahlt ist, versteht sich. Zu sagen ist, was damit im Vorrat geschieht. */
const bon_satz = (b: Bonmarke) => (b.doppelt ? 'Liegt schon vor.' : b.eingeraeumt ? `Ist eingeräumt${b.bereit ? `, ${sachen(b.bereit)} noch nicht` : ''}.` : b.bereit ? `${sachen(b.bereit)} zum Einräumen.` : null);

/**
 * `gemahnt`: eine Mahnung zu etwas, das hier noch offen ist. Sie trägt dessen Marke: „Anna hat überwiesen“ ersetzt dann
 * auch sie. `b`: was an einem Kassenbon einzuräumen ist.
 */
export function mitteilung_neu(d: Dokument, gemahnt = false, heute = tag_schluessel(new Date()), b?: Bonmarke): Mitteilung {
	const was = worum(d);
	const satz = gemahnt ? 'Ist noch offen, bitte überweisen.' : d.doppeltVon ? 'Liegt schon vor.' : ((b && d.aufgabe === null ? bon_satz(b) : null) ?? d.zweifel.find((z) => z.startsWith(SCHON_ABGEHAKT)) ?? status_satz(d, heute));
	return { titel: kopf(d, b?.laden), text: [/[.!?…]$/.test(was) ? was : `${was}.`, satz].filter(Boolean).join(' '), pfad: `/dokument/${d.id}`, marke: marke(gemahnt ? d.doppeltVon! : d.id) };
}

export function mitteilung_erledigt(d: Dokument, von: string): Mitteilung {
	const was =
		d.erledigtAls === 'unnoetig'
			? `${von} sagt: ${d.aufgabe === 'ueberweisen' ? 'muss nicht überwiesen werden' : 'nichts zu tun'}.`
			: d.aufgabe === 'ueberweisen'
				? `${von} hat überwiesen.`
				: `${von} hat das erledigt.`;
	return { titel: kopf(d), text: was, pfad: `/dokument/${d.id}`, marke: marke(d.id) };
}

/** So viele Tage vor der Frist kommt die erste Erinnerung, und so viele höchstens, wenn Feiertage dazwischenliegen (Ostern, Weihnachten). */
const VORHER_TAGE = 3;
export const HOECHSTENS_VORHER_TAGE = 5;

/**
 * Drei Tage vorher, bei einer Überweisung aber spätestens am letzten Arbeitstag der Banken davor: Was am
 * Montag, dem 4. Januar, da sein muss, geht an Silvester hinaus und nicht mehr an Neujahr.
 */
export function erste_erinnerung(faellig: string, aufgabe: string | null): string {
	const sonst = tage_dazu(faellig, -VORHER_TAGE);
	if (aufgabe !== 'ueberweisen') return sonst;
	const bank = bankarbeitstag_davor(faellig);
	return bank < sonst ? bank : sonst;
}

/**
 * Wie dringend es ist: 1 = drei Tage vorher, 2 = am Tag davor oder am
 * letzten Tag, 3 = vorbei. Jede Stufe meldet sich höchstens einmal.
 */
export function stufe_von({ faellig, aufgabe }: Pick<Dokument, 'faellig' | 'aufgabe'>, heute: string): 0 | 1 | 2 | 3 {
	if (faellig === null) return 1;
	const t = tage_zwischen(heute, faellig);
	return t < 0 ? 3 : t <= 1 ? 2 : heute >= erste_erinnerung(faellig, aufgabe) ? 1 : 0;
}

/** „Zum Ausflug anmelden“ geht mitten im Satz klein weiter, „Unterlagen einreichen“ nicht: Hauptwörter bleiben groß. */
const KLEINE_ANFAENGE = /^(?:Ab|Am|An|Auf|Aus|Bei|Beim|Bis|Bitte|Das|Dem|Den|Der|Die|Ein|Eine|Einen|Für|Im|In|Ins|Mit|Nach|Neue|Neuen|Neues|Online|Per|Schriftlich|Über|Um|Unter|Vom|Von|Vor|Zu|Zum|Zur|\p{Lu}\p{Ll}+en(?=$))\b/u;
const im_satz = (s: string) => (KLEINE_ANFAENGE.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const wochentag = new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', weekday: 'long' });

/**
 * Hat die Bank vor der Frist wegen eines Feiertags zu, verspräche „Noch 4 Tage Zeit“ zu viel. Dann steht
 * da, bis wann es noch reicht. Ist auch das vorbei, hilft der Satz nicht mehr.
 */
function vor_dem_feiertag(faellig: string, heute: string): string | null {
	const bank = bankarbeitstag_davor(faellig);
	const noch = tage_zwischen(heute, bank);
	if (noch < 0 || !feiertag_davor(faellig)) return null;
	const wann = noch === 0 ? 'heute noch' : noch === 1 ? 'bis morgen' : `bis ${wochentag.format(new Date(`${bank}T12:00:00Z`))}`;
	return `Bitte ${wann} überweisen, danach ist ${am_wochenende(tage_dazu(bank, 1)) ? 'Wochenende und ' : ''}Feiertag.`;
}

export function mitteilung_erinnerung(d: Dokument, heute: string): Mitteilung {
	const was = im_satz(d.aufgabe === 'ueberweisen' ? 'überweisen' : (d.aufgabeText ?? 'antworten'));
	const t = d.faellig === null ? null : tage_zwischen(heute, d.faellig);
	const satz =
		t === null ? `Seit ${OHNE_FRIST_TAGE} Tagen offen` : t < 0 ? 'Die Frist ist vorbei, noch offen' : t === 0 ? 'Heute ist der letzte Tag' : t === 1 ? 'Morgen ist die Frist' : `Noch ${t} Tage Zeit`;
	const feiertag = d.faellig !== null && t! > 1 && d.aufgabe === 'ueberweisen' ? vor_dem_feiertag(d.faellig, heute) : null;
	return { titel: kopf(d), text: feiertag ?? `${satz}: ${was}.`, pfad: `/dokument/${d.id}`, marke: marke(d.id) };
}

async function personen(): Promise<Person[]> {
	return db
		.select({ id: benutzer.id, oidcSub: benutzer.oidcSub, benutzername: benutzer.benutzername, anzeigename: benutzer.anzeigename, umfang: benutzer.umfang, neuAb: benutzer.neuAb, allesAb: benutzer.allesAb })
		.from(benutzer)
		.orderBy(asc(benutzer.angelegtAm));
}

/** Mit der Zahl fürs App-Symbol und der Liste, welche Mitteilungen noch gelten. */
async function schicken(p: Person, m: Mitteilung, noch = () => true): Promise<boolean> {
	const [z, gilt] = [await zahlen(p), await gueltige(p)];
	if (!noch()) return false;
	await an_person(p.id, { ...m, zahl: p.umfang === 'alles' ? z.neu : z.offen, gilt });
	return true;
}

/* ------------------------------------------------------------------ */
/* Neues                                                               */
/* ------------------------------------------------------------------ */

/** Eben erst abgehakt: Bis zum Ende der Bedenkzeit steht nicht fest, ob es dabei bleibt. */
const nicht_eben_abgehakt = or(isNull(dokument.erledigtAm), eq(dokument.erledigtGemeldet, true));
/** Bis eine Mitteilung dran ist, können Sekunden vergangen sein. „Bitte überweisen“ geht nur hinaus, wenn es in diesem Moment noch stimmt. */
async function noch_zu_tun(id: number, p: Person): Promise<boolean> {
	const d = await eines(id, p);
	return d !== null && d.aufgabe !== null && !d.erledigtAm;
}

/** Was jemand eben weggelegt hat, ruht: Holt er es zurück, meldet es der nächste Lauf. Vermerkt als gemeldet wäre es sonst, ohne dass es jemand bekam. */
const nicht_im_papierkorb = () => {
	const l = papierkorb_nummern();
	return l.length ? notInArray(dokument.id, l) : undefined;
};

export async function neue_melden(jetzt = new Date()): Promise<number> {
	const bereit = await db
		.select()
		.from(dokument)
		.where(
			and(vorhanden, isNull(dokument.gemeldetAm), inArray(dokument.stand, ['gelesen', 'ungelesen']), nicht_eben_abgehakt, nicht_im_papierkorb())
		)
		.orderBy(asc(dokument.id));
	if (bereit.length === 0) return 0;
	let faellig = bereit;
	if (bereit.some((d) => d.quelle === 'scan') && !(await stapel_fertig(jetzt))) faellig = bereit.filter((d) => d.quelle !== 'scan');
	if (faellig.length === 0) return 0;

	// Erst vermerken, dann schicken: Lieber fällt eine Mitteilung aus als dass sie jede Minute kommt. In „Neu“ steht das Dokument so oder so.
	// Bis hierher können Sekunden vergangen sein: Was inzwischen jemand abgehakt hat, ist nicht mehr dabei.
	faellig = await db
		.update(dokument)
		.set({ gemeldetAm: jetzt })
		.where(and(vorhanden, inArray(dokument.id, faellig.map((d) => d.id)), nicht_eben_abgehakt, nicht_im_papierkorb()))
		.returning();
	faellig.sort((a, b) => a.id - b.id);
	const mahnungen = faellig.filter((d) => d.doppeltVon && ist_mahnung(d));
	const noch_offen = mahnungen.length ? new Set((await db.select({ id: dokument.id }).from(dokument).where(and(vorhanden, inArray(dokument.id, mahnungen.map((d) => d.doppeltVon!)), ist_offen))).map((x) => x.id)) : new Set<number>();
	const gemahnt = (d: Dokument) => mahnungen.includes(d) && noch_offen.has(d.doppeltVon!);
	const zu_tun_bei = (d: Dokument) => d.aufgabe !== null || gemahnt(d);
	/** Vielleicht steht eine Frist darin. */
	const ansehen = (d: Dokument) => !d.doppeltVon && bitte_ansehen(d);
	// „Anna hat überwiesen“ ist schon hinaus. Ein „Bitte überweisen“ danach lüde zum Doppeltzahlen ein.
	const offen = faellig.filter((d) => !d.erledigtAm);
	const bons = await bon_marken(offen.map((d) => d.id));
	const hinaus = new Set<number>();
	const weggelegt = new Set<number>();
	/** Jede Mitteilung dauert einen Moment, und so lange kann jemand etwas weglegen. */
	const noch_da = (d: Dokument) => !im_papierkorb(d.id) || (weggelegt.add(d.id), false);
	for (const p of await personen()) {
		const fuer_p = offen.filter((d) => noch_da(d) && darf_sehen(p, d.besitzer) && (p.umfang === 'alles' || zu_tun_bei(d) || ansehen(d)));
		if (fuer_p.length > EINZELN) {
			const zu_tun = fuer_p.filter((d) => zu_tun_bei(d) || ansehen(d) || einzuraeumen(bons.get(d.id))).length;
			await schicken(p, {
				titel: `${fuer_p.length} neue Dokumente`,
				text: zu_tun === 0 ? 'Nichts davon musst du erledigen.' : zu_tun === 1 ? 'Bei einem ist etwas zu tun.' : `Bei ${zu_tun} ist etwas zu tun.`,
				pfad: zu_tun && p.umfang !== 'alles' && !fuer_p.some(ansehen) ? '/offen' : '/neu',
				marke: 'stapel'
			});
			for (const d of fuer_p) hinaus.add(d.id);
			continue;
		}
		for (const d of fuer_p) {
			const gilt = !zu_tun_bei(d) || (await noch_zu_tun(d.doppeltVon ?? d.id, p));
			if (noch_da(d) && gilt && (await schicken(p, mitteilung_neu(d, gemahnt(d), tag_schluessel(jetzt), bons.get(d.id)), () => noch_da(d)))) hinaus.add(d.id);
		}
	}
	// Bekam es deshalb noch niemand, ist es beim nächsten Lauf wieder dran, falls es zurückkommt.
	const noch_einmal = [...weggelegt].filter((id) => !hinaus.has(id));
	if (noch_einmal.length) await db.update(dokument).set({ gemeldetAm: null }).where(inArray(dokument.id, noch_einmal));
	return faellig.length - noch_einmal.length;
}

/** Kommt vom Scanner noch etwas? Dann wartet der ganze Stapel, damit es eine Mitteilung wird und nicht zwanzig. */
async function stapel_fertig(jetzt: Date): Promise<boolean> {
	const stapel = await db
		.select({ am: dokument.hinzugefuegtAm, stand: dokument.stand })
		.from(dokument)
		.where(and(vorhanden, eq(dokument.quelle, 'scan'), isNull(dokument.gemeldetAm)));
	const ruhe = jetzt.getTime() - Math.max(...stapel.map((x) => x.am.getTime()));
	if (ruhe >= STAPEL_HOECHSTENS_MS) return true;
	if (ruhe < STAPEL_RUHE_MS || stapel.some((x) => x.stand === 'wartet')) return false;
	// Antwortet Paperless nicht, wartet nur der Stapel. Was sonst bereitliegt, geht trotzdem hinaus.
	return !(await liest_noch_ein().catch(() => true));
}

/* ------------------------------------------------------------------ */
/* Erledigtes                                                          */
/* ------------------------------------------------------------------ */

/** Sagt den anderen Bescheid. Läuft kurz nach dem Abhaken und zur Sicherheit jede Minute. Auch wenn es gleich danach jemand weglegt: Auf dem anderen Telefon steht noch „Bitte überweisen“. */
export async function erledigte_melden(jetzt = new Date()): Promise<number> {
	const faellig = await db
		.select()
		.from(dokument)
		.where(and(vorhanden, isNotNull(dokument.erledigtAm), eq(dokument.erledigtGemeldet, false), lte(dokument.erledigtAm, new Date(jetzt.getTime() - BEDENKZEIT_MS))));
	if (faellig.length === 0) return 0;
	const alle = await personen();
	for (const d of faellig) {
		const [frei] = await db
			.update(dokument)
			.set({ erledigtGemeldet: true })
			.where(and(vorhanden, eq(dokument.id, d.id), eq(dokument.erledigtGemeldet, false), isNotNull(dokument.erledigtAm)))
			.returning({ id: dokument.id });
		if (!frei) continue;
		const von = alle.find((p) => p.id === d.erledigtVon);
		if (!von) continue;
		for (const p of alle) if (p.id !== von.id && darf_sehen(p, d.besitzer)) await schicken(p, mitteilung_erledigt(d, vorname(von)));
	}
	return faellig.length;
}

/** Nach der Bedenkzeit gleich melden, statt auf den nächsten vollen Lauf zu warten. */
export function bald_melden() {
	setTimeout(() => void erledigte_melden().catch((f) => console.error('[erledigt] nicht gemeldet:', (f as Error).message)), BEDENKZEIT_MS + 500).unref();
}

/** War das Erledigen schon gemeldet und wird zurückgenommen, müssen es die anderen wissen. */
export async function wieder_offen_melden(d: Dokument, von: Person) {
	for (const p of await personen()) {
		if (p.id === von.id || !darf_sehen(p, d.besitzer)) continue;
		await schicken(p, { titel: kopf(d), text: `${vorname(von)} sagt: doch noch offen.`, pfad: `/dokument/${d.id}`, marke: marke(d.id) });
	}
}

/* ------------------------------------------------------------------ */
/* Erinnern                                                            */
/* ------------------------------------------------------------------ */

export async function erinnern(jetzt = new Date()): Promise<number> {
	const h = stunde_jetzt(jetzt);
	if (h < 9 || h >= 20) return 0;
	const heute = tag_schluessel(jetzt);
	const alle = await db
		.select()
		.from(dokument)
		.where(
			and(
				vorhanden,
				ist_offen,
				ne(dokument.stand, 'wartet'),
				// Ein Scan, dessen Stapel noch nicht fertig ist, meldet sich gleich zum ersten Mal.
				isNotNull(dokument.gemeldetAm),
				or(
					lte(dokument.faellig, tage_dazu(heute, HOECHSTENS_VORHER_TAGE)),
					and(isNull(dokument.faellig), lte(dokument.hinzugefuegtAm, new Date(jetzt.getTime() - OHNE_FRIST_TAGE * 86_400_000)))
				)
			)
		);
	let n = 0;
	for (const d of alle) {
		const stufe = stufe_von(d, heute);
		if (stufe <= d.erinnert) continue;
		const [noch] = await db.update(dokument).set({ erinnert: stufe }).where(and(vorhanden, eq(dokument.id, d.id), ist_offen, lt(dokument.erinnert, stufe))).returning({ id: dokument.id });
		if (!noch) continue;
		// Kam es erst heute, war die erste Mitteilung schon Erinnerung genug. Außer es hat erst danach jemand unter „Offen“ gestellt: Dann stand darin noch nichts davon.
		if (!d.vonHand && d.gemeldetAm && tag_schluessel(d.gemeldetAm) === heute) continue;
		for (const p of await personen()) if (await noch_zu_tun(d.id, p)) await schicken(p, mitteilung_erinnerung(d, heute));
		n++;
	}
	return n;
}
