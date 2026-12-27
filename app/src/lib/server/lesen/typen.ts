import type { Zahlweise } from '#lib/dokument';

/**
 * Was eine feste Regel oder die KI im Text gefunden haben will, noch
 * ungeprüft. `wortlaut` sind die Stellen, wörtlich wie im Dokument.
 */
export type Rohfund = {
	/** Worum es geht, in höchstens fünf Wörtern. */
	kurz: string;
	zahlweise: Zahlweise;
	betrag?: number | null;
	waehrung?: string | null;
	/** Fester Tag, bis zu dem etwas zu tun ist. */
	faellig?: string | null;
	/** Oder eine Frist in Tagen, gerechnet ab dem Belegdatum. */
	frist_tage?: number | null;
	empfaenger?: string | null;
	iban?: string | null;
	bic?: string | null;
	zweck?: string | null;
	/** Was zu tun ist, wenn es keine Überweisung ist: „Zum Ausflug anmelden“. */
	antwort?: string | null;
	wortlaut: { betrag?: string | null; zahlung?: string | null; frist?: string | null };
};

/** Das Ergebnis nach allen Prüfungen, so wie es in die Datenbank kommt. */
export type Gelesen = {
	kurz: string;
	betrag: number | null;
	waehrung: string;
	zahlweise: Zahlweise;
	aufgabe: 'ueberweisen' | 'antworten' | null;
	aufgabeText: string | null;
	faellig: string | null;
	empfaenger: string | null;
	iban: string | null;
	bic: string | null;
	zweck: string | null;
	/** Warum etwas nicht sicher ist, in ganzen Sätzen für die Seite des Belegs. */
	zweifel: string[];
	/** Was auf der Seite markiert werden soll; die erste Schreibweise, die sich findet, gilt. */
	markieren: { was: 'betrag' | 'zahlung' | 'frist' | 'zweck' | 'iban'; texte: string[] }[];
	gelesenMit: string;
};
