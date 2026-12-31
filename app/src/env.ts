import { defineEnvVars } from '@sveltejs/kit/env';

/**
 * Alle Umgebungsvariablen von Kvit an einer Stelle, mit Prüfung beim
 * Start. Fährt der Server hoch, stimmt die Konfiguration, statt dass das
 * erste Dokument in einen Fehler läuft. Ohne Paperless-Zugang startet eine leere
 * Installation mit der einmaligen Einrichtung.
 *
 * Ob OpenID Connect nur halb eingerichtet ist, prüft `anmeldung_konfig()`
 * in lib/server/anmeldung_konfig.ts beim Start.
 */

/** Pflichtwert: muss gesetzt und nicht leer sein. */
const pflicht = (name: string) => (wert: string | undefined) => {
	if (!wert) throw new Error(`${name} fehlt.`);
	return wert;
};

/** Darf fehlen – dann ist die zugehörige Funktion schlicht aus. */
const freiwillig = (wert: string | undefined) => wert?.trim() || undefined;

/** Kommaliste, leer = keine Einträge. */
const liste = (wert: string | undefined) =>
	(wert ?? '')
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);

/** Name eines Zusatzfelds in Paperless. „aus“ heißt: Dieses führt Kvit nicht. */
const feld = (standard: string) => (wert: string | undefined) => {
	const w = freiwillig(wert) ?? standard;
	return w.toLowerCase() === 'aus' ? undefined : w;
};

/** http(s)-Adresse ohne Schrägstrich am Ende, oder leer. */
const adresse = (name: string) => (wert: string | undefined) => {
	const w = freiwillig(wert);
	if (!w) return undefined;
	let url: URL;
	try {
		url = new URL(w);
	} catch {
		throw new Error(`${name} ist keine Adresse: "${w}".`);
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${name} muss mit http:// oder https:// beginnen.`);
	return w.replace(/\/+$/, '');
};

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'Postgres-Verbindung, z. B. postgres://kvit:passwort@db:5432/kvit',
		schema: pflicht('DATABASE_URL')
	},
	DB_VERBINDUNGEN: {
		description: 'Höchstzahl gleichzeitiger Datenbankverbindungen. Standard 10; mit PGlite in der Entwicklung 1.',
		schema: (wert) => Number(wert) || 10
	},
	SCHEIN_BENUTZER: {
		description: 'Nur in `npm run dev`: ohne Anmeldung als dieser Benutzername angemeldet. Im gebauten Server ohne Wirkung.',
		schema: freiwillig
	},
	TZ: {
		description:
			'Zeitzone für Uhrzeiten, Tage und die Nachtruhe, für alle Geräte gleich, z. B. Europe/Zurich. Standard: Europe/Berlin.',
		public: true,
		schema: (wert) => {
			const zone = wert?.trim() || 'Europe/Berlin';
			try {
				new Intl.DateTimeFormat('de-DE', { timeZone: zone });
			} catch {
				throw new Error(`TZ kennt die Zeitzone "${zone}" nicht. Beispiel: Europe/Berlin.`);
			}
			return zone;
		}
	},

	/* --- Anmeldung über OpenID Connect (freiwillig) -------------------
	 * Ohne sie meldet man sich mit dem Konto aus Paperless an. */
	OIDC_ISSUER: {
		description:
			'Adresse des OpenID-Connect-Anbieters (Issuer), unter der /.well-known/openid-configuration liegt, z. B. https://sso.example.org/realms/haushalt. Leer = Anmeldung mit dem Konto aus Paperless. Braucht OIDC_CLIENT_ID.',
		// Der Schrägstrich am Ende gehört bei manchen Anbietern dazu.
		schema: (wert) => {
			const w = freiwillig(wert);
			adresse('OIDC_ISSUER')(w);
			return w;
		}
	},
	OIDC_CLIENT_ID: { description: 'Client-ID von Kvit beim Anbieter. Braucht OIDC_ISSUER.', schema: freiwillig },
	OIDC_CLIENT_SECRET: {
		description: 'Client-Secret. Leer = öffentlicher Client: Kvit meldet sich dann nur mit PKCE an, ohne Secret.',
		schema: freiwillig
	},
	OIDC_NAME: {
		description: 'Beschriftung des Knopfs „Mit … anmelden“. Standard: SSO.',
		schema: (wert) => wert?.trim() || 'SSO'
	},
	OIDC_SCOPES: {
		description:
			'Scopes, durch Leerzeichen getrennt. Leer = "openid profile email", dazu offline_access und bei OIDC_GRUPPEN groups, wenn der Anbieter es anbietet. Ohne Refresh-Token gleicht Kvit Name und Bild nur bei der Anmeldung ab, nicht täglich.',
		schema: (wert) => {
			const teile = (wert ?? '').split(/[\s,]+/).filter(Boolean);
			if (teile.length === 0) return undefined;
			if (!teile.includes('openid')) throw new Error('OIDC_SCOPES muss "openid" enthalten.');
			return teile;
		}
	},
	OIDC_GRUPPEN: {
		description: 'Kommaliste von Gruppen aus dem Anspruch `groups`. Nur wer in einer davon ist, kommt hinein. Leer = jede Person, die der Anbieter durchlässt.',
		schema: liste
	},

	/* --- Styr ----------------------------------------------------------- */
	EIGENE_ADRESSE: {
		description:
			'Unter welcher Adresse Styr Kvit erreicht, z. B. http://kvit:3000. Nur nötig, wenn sie sich von der im Browser (ORIGIN) unterscheidet. Daraus ergibt sich, unter welcher Kvit nach Styr sucht.',
		schema: adresse('EIGENE_ADRESSE')
	},

	/* --- Web Push. Fehlen die Schlüssel, gibt es keine Mitteilungen. --- */
	VAPID_PUBLIC_KEY: {
		description: 'Öffentlicher VAPID-Schlüssel für Web Push. Erzeugen mit `npx web-push generate-vapid-keys`.',
		public: true,
		schema: freiwillig
	},
	VAPID_PRIVATE_KEY: { description: 'Privater VAPID-Schlüssel. Leer = keine Mitteilungen.', schema: freiwillig },
	VAPID_SUBJECT: { description: 'Kontakt für den Push-Dienst, z. B. mailto:admin@example.org. Das Abbild nimmt sonst die Projektseite, ohne Docker gibt es ohne ihn keine Mitteilungen.', schema: freiwillig },

	/* --- Paperless ------------------------------------------------------
	 * Damit fängt Kvit an. Was in den Einstellungen steht, geht vor, bis sich
	 * hier etwas ändert (lib/server/zugang.ts). */
	PAPERLESS_URL: {
		description: 'Adresse von Paperless-ngx, wie Kvit sie erreicht, z. B. https://paperless.example.org',
		schema: (wert) => adresse('PAPERLESS_URL')(wert) ?? ''
	},
	PAPERLESS_TOKEN: {
		description: 'API-Token aus dem Profil des Paperless-Kontos für Kvit. Im Lesemodus genügen Leserechte und Freigaben für alle Belege.',
		schema: (wert) => freiwillig(wert) ?? ''
	},
	PAPERLESS_LINK: {
		description: 'Adresse von Paperless im Browser, wenn sie eine andere ist. Leer = PAPERLESS_URL.',
		schema: adresse('PAPERLESS_LINK')
	},
	PAPERLESS_NUR_LESEN: {
		description: '"an": Kvit ändert in Paperless nichts.',
		schema: (wert) => wert?.trim().toLowerCase() === 'an'
	},
	FELD_BETRAG: {
		description: 'Zusatzfeld in Paperless für den Betrag, Datentyp Geldbetrag. Fehlt es dort, legt Kvit es an. "aus" = nicht führen. Standard: Betrag.',
		schema: feld('Betrag')
	},
	FELD_FAELLIG: { description: 'Dasselbe für die Frist, Datentyp Datum. Standard: Fällig am.', schema: feld('Fällig am') },
	FELD_ERLEDIGT: { description: 'Dasselbe für den Tag, an dem es erledigt war, Datentyp Datum. Standard: Erledigt am.', schema: feld('Erledigt am') },

	/* --- Lesen mit KI (freiwillig) -------------------------------------- */
	KI_ANBIETER: { description: 'claude, openai, kompatibel oder aus. Ohne Angabe wie bisher Claude mit ANTHROPIC_API_KEY, sonst ohne KI.', schema: freiwillig },
	BONERKENNUNG: {
		description: 'paperless liest den Text lokal, auto nutzt bei Bedarf den gewählten Bildanbieter, aus schaltet die Bonerkennung ab.',
		schema: (wert) => {
			const modus = freiwillig(wert) ?? 'auto';
			if (modus !== 'auto' && modus !== 'paperless' && modus !== 'aus') throw new Error('Für BONERKENNUNG gilt paperless, auto oder aus.');
			return modus;
		}
	},
	KI_NUR_BONS: {
		description: 'Mit „an“ darf nur die Bonerkennung Bilder an den Anbieter schicken. Dokumenttexte liest Kvit lokal.',
		schema: (wert) => {
			const w = freiwillig(wert);
			if (w && w !== 'an' && w !== 'aus') throw new Error('Für KI_NUR_BONS gilt an oder aus.');
			return w === 'an';
		}
	},
	KI_SCHLUESSEL: { description: 'Schlüssel für den gewählten Anbieter. Bei einem eigenen Server freiwillig.', schema: freiwillig },
	KI_ADRESSE: { description: 'Nur für kompatibel, etwa http://ollama:11434/v1.', schema: freiwillig },
	KI_MODELL: { description: 'Modell für Dokumente und Bons. Ohne Angabe gilt die Vorgabe des Anbieters in ki_konfig.ts.', schema: freiwillig },
	ANTHROPIC_API_KEY: { description: 'Bisheriger Schlüssel für die Claude-API.', schema: freiwillig },
	ANTHROPIC_BASE_URL: { description: 'Andere Adresse für die Claude-API, etwa die Attrappe der Probewelt. Leer = die echte.', schema: adresse('ANTHROPIC_BASE_URL') },
	KI_OHNE: {
		description:
			'Kommaliste weiterer Dokumenttypen, deren Text Kvit nicht an die KI gibt und die nie mit Betrag in einer Mitteilung stehen. Was nach Lohn heißt (Lohnabrechnung, Gehaltsabrechnung, Payslip, …), gehört immer dazu. "keine" = auch Lohn geht hinaus.',
		schema: liste
	},

	/* --- Sonstiges ------------------------------------------------------ */
	METRIK_URL: {
		description:
			'Zahlen über Kvit selbst jede Minute im Prometheus-Textformat dorthin schicken, z. B. http://victoriametrics:8428/api/v1/import/prometheus. Leer = aus.',
		schema: freiwillig
	},
	METRIK_SCHLUESSEL: {
		description: 'Dieselben Zahlen zum Abholen unter /metrics, für Prometheus. Wer sie will, schickt diesen Schlüssel mit (Authorization: Bearer …). Leer = /metrics gibt es nicht.',
		schema: freiwillig
	}
});
