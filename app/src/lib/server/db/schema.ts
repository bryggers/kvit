/**
 * Datenmodell von Kvit.
 *
 * - Personen: `benutzer`, `benutzer_bild`, `sitzung`, `push_anmeldung`
 *   (ein Gerät je Zeile).
 * - `gesehen`: wer welches Dokument schon abgehakt hat.
 * - `dokument`: ein Dokument aus Paperless, das neu ist oder war, seit
 *   Kvit läuft. Paperless bleibt der Bestand; hier steht, was Kvit
 *   gelesen und gemeldet hat und ob es erledigt ist.
 * - `bon`: was auf einem Kassenbon steht, Zeile für Zeile.
 * - `merker`: kleine Werte von Kvit selbst, etwa bis zu welchem Dokument
 *   es schon alles kennt.
 * - `zugang`: Adresse und Token von Paperless, wenn sie in den
 *   Einstellungen stehen statt in der Umgebung, und die von Styr.
 */
import {
	boolean,
	customType,
	date,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import type { Stelle } from '#lib/dokument';
import type { BonPosten } from '../lesen/bon';

/** `bytea` für das Profilbild; postgres-js liefert und nimmt Bytes. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
	dataType: () => 'bytea'
});

const zeit = (name: string) => timestamp(name, { withTimezone: true });

/* ------------------------------------------------------------------ */
/* Personen                                                            */
/* ------------------------------------------------------------------ */

/**
 * `oidc_sub` ist der unveränderliche Schlüssel der Person: bei OpenID
 * Connect der aus dem ID-Token; Name, E-Mail und Bild kommen dann vom
 * Anbieter und werden bei der Anmeldung und täglich abgeglichen
 * (lib/server/abgleich.ts). Wer sich mit dem Konto aus Paperless anmeldet,
 * hat hier `paperless:<Nummer>` (lib/server/paperless_konto.ts).
 */
export const benutzer = pgTable(
	'benutzer',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		oidcSub: text('oidc_sub'),
		benutzername: text('benutzername').notNull(),
		anzeigename: text('anzeigename').notNull(),
		email: text('email'),
		/** Was gemeldet wird: `alles`, oder `offen` für nur das, was eine Handlung braucht. */
		umfang: text('umfang').notNull().default('alles'),
		/** Was davor kam, gilt für diese Person als gesehen. Steht seit ihrer ersten Anmeldung fest. */
		neuAb: zeit('neu_ab').notNull().defaultNow(),
		/** Was keine Aufgabe hat, zählt erst ab hier: seit sie zum ersten Mal `alles` bekommt (umfang.ts). Leer: ab `neu_ab`. */
		allesAb: zeit('alles_ab'),
		/** `picture` vom Anbieter (nur http/https), Quelle für `benutzer_bild`. */
		bildUrl: text('bild_url'),
		/** Letzter gelungener Abgleich mit dem Anbieter. */
		abgeglichenAm: zeit('abgeglichen_am'),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
		zuletztGesehenAm: zeit('zuletzt_gesehen_am')
	},
	(t) => [
		uniqueIndex('benutzer_oidc_sub_idx').on(t.oidcSub)
	]
);
export type Benutzer = typeof benutzer.$inferSelect;

/**
 * Das Profilbild als Bytes. Kvit liefert es selbst unter
 * /benutzerbild/[id] aus: So ist es auch da, wenn der Anbieter gerade
 * nicht antwortet. Ein selbst hochgeladenes (`eigen`) fasst der tägliche
 * Abgleich nie an.
 */
export const benutzerBild = pgTable('benutzer_bild', {
	benutzerId: uuid('benutzer_id')
		.primaryKey()
		.references(() => benutzer.id, { onDelete: 'cascade' }),
	mime: text('mime').notNull(),
	daten: bytea('daten').notNull(),
	/** ETag der Quelle, für If-None-Match beim nächsten Abgleich. */
	etag: text('etag'),
	geholtAm: zeit('geholt_am').notNull().defaultNow(),
	eigen: boolean('eigen').notNull().default(false)
});

export const sitzung = pgTable(
	'sitzung',
	{
		/** SHA-256 der Sitzung (lib/server/auth.ts). Sie selbst steht nur im Cookie. */
		id: text('id').primaryKey(),
		benutzerId: uuid('benutzer_id')
			.notNull()
			.references(() => benutzer.id, { onDelete: 'cascade' }),
		laeuftAbAm: zeit('laeuft_ab_am').notNull(),
		/** Refresh-Token des Anbieters für den täglichen Abgleich. Leer bei der Anmeldung über Paperless. */
		refreshToken: text('refresh_token'),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow()
	},
	(t) => [index('sitzung_benutzer_idx').on(t.benutzerId)]
);

export const pushAnmeldung = pgTable(
	'push_anmeldung',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		benutzerId: uuid('benutzer_id')
			.notNull()
			.references(() => benutzer.id, { onDelete: 'cascade' }),
		endpunkt: text('endpunkt').notNull(),
		p256dh: text('p256dh').notNull(),
		auth: text('auth').notNull(),
		geraetename: text('geraetename'),
		/**
		 * Nachtruhe: von bis in vollen Stunden der eingestellten Zeitzone.
		 * Was dann ausfällt, zählt `ruheVerpasst`, und am Ende der Ruhe kommt
		 * eine Zusammenfassung. Leer = aus.
		 */
		ruheVon: smallint('ruhe_von'),
		ruheBis: smallint('ruhe_bis'),
		ruheVerpasst: integer('ruhe_verpasst').notNull().default(0),
		angelegtAm: zeit('angelegt_am').notNull().defaultNow(),
		zuletztBenutztAm: zeit('zuletzt_benutzt_am'),
		/** Letzter Fehler des Push-Dienstes, zum Anzeigen in den Einstellungen. */
		letzterFehler: text('letzter_fehler')
	},
	(t) => [uniqueIndex('push_endpunkt_idx').on(t.endpunkt)]
);
export type PushAnmeldung = typeof pushAnmeldung.$inferSelect;

/* ------------------------------------------------------------------ */
/* Dokumente                                                           */
/* ------------------------------------------------------------------ */

export const dokument = pgTable(
	'dokument',
	{
		/** Die ID aus Paperless. */
		id: integer('id').primaryKey(),
		titel: text('titel').notNull(),
		absender: text('absender'),
		/** Dokumenttyp aus Paperless, etwa „Rechnung“. */
		art: text('art'),
		/** Wem es in Paperless gehört (Benutzername dort). Leer = dem ganzen Haushalt. */
		besitzer: text('besitzer'),
		/** Im Lesemodus verschwunden. Bei erneuter Freigabe bleiben die Haken erhalten. */
		fehlt: boolean('fehlt').notNull().default(false),
		/** Datum auf dem Beleg. */
		datum: date('datum').notNull(),
		hinzugefuegtAm: zeit('hinzugefuegt_am').notNull(),
		dateiname: text('dateiname'),
		/** `mail`, `scan` oder `hochgeladen`, aus der Aufgabenliste von Paperless. */
		quelle: text('quelle').notNull().default('hochgeladen'),
		/** Trägt in Paperless noch das Eingangs-Tag. Es geht weg, wenn alle, die alles bekommen, es gesehen haben. */
		eingang: boolean('eingang').notNull().default(true),
		/** Seit wann es in „Neu“ steht: seit Kvit es kennt, oder seit es jemand zurückgelegt hat. Wann es nach Paperless kam, sagt das nicht: Beim ersten Start lag dort vielleicht noch der halbe Sommer. */
		neuSeit: zeit('neu_seit').notNull().defaultNow(),

		/** `wartet` (die KI von Paperless ist noch dran), `gelesen` oder `ungelesen` (aufgegeben). */
		stand: text('stand').notNull().default('wartet'),
		versuche: smallint('versuche').notNull().default(0),

		/** Worum es geht, in wenigen Worten: „Rechnung Dezember“. */
		kurz: text('kurz'),
		betrag: numeric('betrag', { precision: 12, scale: 2, mode: 'number' }),
		waehrung: text('waehrung').notNull().default('EUR'),
		/** Siehe `Zahlweise` in lib/dokument.ts. */
		zahlweise: text('zahlweise'),
		/** `ueberweisen` oder `antworten`. Leer = nichts zu tun. */
		aufgabe: text('aufgabe'),
		/** Was zu tun ist, wenn es keine Überweisung ist: „Zum Ausflug anmelden“. */
		aufgabeText: text('aufgabe_text'),
		faellig: date('faellig'),
		empfaenger: text('empfaenger'),
		iban: text('iban'),
		bic: text('bic'),
		zweck: text('zweck'),
		/** `gleich`, `anders` oder `erste`, verglichen mit früheren Belegen desselben Absenders. */
		ibanVergleich: text('iban_vergleich'),
		/** Datum des Belegs, auf dem dieselbe (`gleich`) oder die bisherige (`anders`) IBAN stand. */
		ibanZuletzt: date('iban_zuletzt'),
		/** Dieselbe Rechnung liegt schon vor, etwa als Mail und noch einmal als Brief. */
		doppeltVon: integer('doppelt_von'),
		/** Jemand hat es selbst unter „Offen“ gestellt. Dann nimmt es kein Lesen dort wieder weg. */
		vonHand: boolean('von_hand').notNull().default(false),
		/** Wo auf den Seiten steht, was Kvit gelesen hat (lib/server/seiten.ts). */
		stellen: jsonb('stellen').$type<Stelle[]>().notNull().default([]),
		/** Warum Kvit sich nicht sicher ist, in ganzen Sätzen. */
		zweifel: jsonb('zweifel').$type<string[]>().notNull().default([]),
		/** `regel:<name>` oder das Modell. */
		gelesenMit: text('gelesen_mit'),

		/** Wann der Push hinausging. Gesetzt auch, wenn bewusst keiner kam. */
		gemeldetAm: zeit('gemeldet_am'),
		/** Wie weit schon erinnert wurde, siehe `stufe_von` in melden.ts. 0 = noch gar nicht. */
		erinnert: smallint('erinnert').notNull().default(0),
		erledigtAm: zeit('erledigt_am'),
		erledigtVon: uuid('erledigt_von').references(() => benutzer.id, { onDelete: 'set null' }),
		/** `getan` oder `unnoetig` („Muss ich nicht überweisen“). */
		erledigtAls: text('erledigt_als'),
		/** Wissen es die anderen schon? */
		erledigtGemeldet: boolean('erledigt_gemeldet').notNull().default(false),
		/** Wer gerade überweist (IBAN kopiert, GiroCode geöffnet), damit nicht beide zahlen. */
		dranVon: uuid('dran_von').references(() => benutzer.id, { onDelete: 'set null' }),
		dranSeit: zeit('dran_seit')
	},
	(t) => [index('dokument_eingang_idx').on(t.eingang), index('dokument_aufgabe_idx').on(t.aufgabe), index('dokument_stand_idx').on(t.stand)]
);
export type Dokument = typeof dokument.$inferSelect;

/** Wer welches Dokument abgehakt hat. „Neu“ ist für jede Person, was hier noch fehlt. */
export const gesehen = pgTable(
	'gesehen',
	{
		dokumentId: integer('dokument_id')
			.notNull()
			.references(() => dokument.id, { onDelete: 'cascade' }),
		benutzerId: uuid('benutzer_id')
			.notNull()
			.references(() => benutzer.id, { onDelete: 'cascade' }),
		am: zeit('am').notNull().defaultNow(),
		/** Im Lesemodus gesetzte Haken ändern auch bei späterer Schreibfreigabe kein Eingangs-Tag. */
		nurLokal: boolean('nur_lokal').notNull().default(false)
	},
	(t) => [primaryKey({ columns: [t.dokumentId, t.benutzerId] })]
);

/**
 * Ein Kassenbon, gelesen für den Vorrat in Styr (lib/server/bons.ts). Eine
 * Zeile gibt es für jedes Dokument, das Kvit daraufhin angesehen hat. Was
 * davon eingeräumt ist, weiß nur Styr; hier steht, wer es zuletzt tat.
 */
export const bon = pgTable('bon', {
	/** Kein Fremdschlüssel: Löscht jemand den Beleg und scannt ihn besser noch einmal ein, soll Kvit den Bon wiedererkennen (bons.ts › aufraeumen). */
	dokumentId: integer('dokument_id').primaryKey(),
	/** `gelesen`, `keiner` (ist kein Kassenbon), `pruefen` (Bontext unvollständig), `gescheitert`, `unklar` (die Datei war nicht zu haben, vielleicht ist es keiner) oder `wartet` (Styr antwortete nicht). */
	stand: text('stand').notNull(),
	/** Wie oft es zuletzt hintereinander nicht ging, beim Lesen oder bei Styr, und wann. Danach richtet sich die Pause. */
	versuche: smallint('versuche').notNull().default(0),
	versuchtAm: zeit('versucht_am').notNull().defaultNow(),
	/** Jemand hat „Artikel lesen“ getippt. Dann zählt nicht, wonach es aussieht. */
	gefragt: boolean('gefragt').notNull().default(false),
	laden: text('laden'),
	/** Tag und Uhrzeit des Einkaufs, wie auf dem Bon. */
	tag: date('tag'),
	uhrzeit: text('uhrzeit'),
	summe: numeric('summe', { precision: 12, scale: 2, mode: 'number' }),
	waehrung: text('waehrung'),
	/** Alle Zeilen zusammen ergeben die Summe. */
	stimmt: boolean('stimmt').notNull().default(false),
	/** Etwas ist storniert, und welcher Artikel das war, ist nicht zu sagen. */
	stornoOffen: boolean('storno_offen').notNull().default(false),
	/** Er belegt, dass bezahlt ist: Seine Summe gilt auch für den Beleg. Nicht bei einer Rechnung oder wenn noch jemand Geld will. */
	bezahlt: boolean('bezahlt').notNull().default(false),
	posten: jsonb('posten').$type<BonPosten[]>().notNull().default([]),
	/** Derselbe Bon liegt schon vor, noch einmal eingescannt. */
	doppeltVon: integer('doppelt_von'),
	/** Unter welcher Nummer Styr ihn kennt, wenn es nicht seine eigene ist: die des ersten Scans, von dem schon etwas eingeräumt war (bons.ts › fuer_sich). */
	nummer: integer('nummer'),
	/** Wie viele Zeilen Styr einräumen könnte, zuletzt gefragt. Für Liste und Mitteilung. */
	bereit: smallint('bereit').notNull().default(0),
	/** Wann Styr zuletzt etwas dazu gesagt hat. Leer: `bereit` und `eingeraeumt` gelten erst, wenn es das tut. */
	abgeglichenAm: zeit('abgeglichen_am'),
	/** Darf Kvit ihn von selbst einräumen? Nicht mehr, wenn es schon einmal jemand zurückgenommen hat. */
	vonSelbst: boolean('von_selbst').notNull().default(true),
	/** Etwas davon ist in Styr eingeräumt. */
	eingeraeumt: boolean('eingeraeumt').notNull().default(false),
	/** Wann zuletzt und von wem. Ohne `eingeraeumtVon` von selbst, ohne beides weiß Kvit es nicht. */
	eingeraeumtAm: zeit('eingeraeumt_am'),
	eingeraeumtVon: uuid('eingeraeumt_von').references(() => benutzer.id, { onDelete: 'set null' }),
	/** Seit wann es den Beleg nicht mehr gibt, und wem er gehörte. */
	geloeschtAm: zeit('geloescht_am'),
	besitzer: text('besitzer')
});
export type Bon = typeof bon.$inferSelect;

export const merker = pgTable('merker', {
	name: text('name').primaryKey(),
	wert: text('wert').notNull(),
	am: zeit('am').notNull().defaultNow()
});

/** Zugänge aus den Einstellungen: Paperless (lib/server/zugang.ts, ohne Zeile gilt die Umgebung) und Styr (lib/server/styr.ts). */
export const zugang = pgTable('zugang', {
	dienst: text('dienst').primaryKey(),
	url: text('url').notNull(),
	schluessel: text('schluessel').notNull(),
	/** Adresse im Browser, wenn sie eine andere ist. */
	link: text('link'),
	/** Nur Paperless: was beim Sichern in der Umgebung stand, der Token nur als Abdruck. Was dort später jemand ändert, gilt wieder. */
	umgebung: jsonb('umgebung').$type<{ url: string; schluessel: string; link: string | null }>(),
	angelegtVon: uuid('angelegt_von').references(() => benutzer.id, { onDelete: 'set null' }),
	geaendertAm: zeit('geaendert_am').notNull().defaultNow()
});
