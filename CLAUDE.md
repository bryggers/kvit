# Kvit – Projektgedächtnis (Kern)

**Kvit** ist die App neben Paperless-ngx: ein Push je neuem Dokument, eine Liste dessen,
was zu überweisen oder zu beantworten ist, die Ablage mit Suche und die Ausgaben. Der Name steht groß
(„Kvit“), technisch klein (`kvit`). Das Repo ist öffentlich.

| | |
|---|---|
| Stack | SvelteKit 3, Svelte 5, PostgreSQL 18, Drizzle, Node-Adapter, `web-push`, pdf.js |
| Anmeldung | OpenID Connect, sonst das Konto aus Paperless |
| KI | Claude Haiku über das offizielle SDK, Structured Outputs |
| Gerüst | aus Vink übernommen (Rahmen, Tab-Leiste, Blätter, Anmeldung, Push) |
| Lizenz | AGPL-3.0-or-later |

## Wegweiser

| Datei | Inhalt |
|---|---|
| [docs/architektur.md](docs/architektur.md) | Weg eines Dokuments, Tabellen, warum so. **Vor Änderungen am Server lesen** |
| [docs/oberflaeche.md](docs/oberflaeche.md) | Ansichten, Farben, Bedienung, Entscheidungen |
| [docs/betrieb.md](docs/betrieb.md) | Einrichten, Anmeldung, Dokumenttypen, Sicherung, Überwachung, Lesetest |
| [docs/lizenzen.md](docs/lizenzen.md) | Abhängigkeiten, Schriften, Symbole |
| [docs/aenderungsverlauf.md](docs/aenderungsverlauf.md) | Verlauf, neue Einträge oben |

Zur eigenen Instanz gehört eine `CLAUDE.local.md` daneben (nicht im Repo).

## Entwickeln

```sh
cd app
npm ci
cp .env.lokal.example .env
mkdir -p .lokal
npm run dev:db          # PGlite auf 54360, läuft weiter
npm run db:migrate
npm run probewelt       # nachgebautes Paperless, Styr und Claude-API auf 59110, läuft weiter
npm run dev             # http://127.0.0.1:5182, angemeldet als „anna“
```

Das nachgebaute Styr verbindet man in den Einstellungen: `http://127.0.0.1:59110`, Schlüssel `styr_probewelt`. Dann liest Kvit
den Kassenbon darin.

Ohne `SCHEIN_BENUTZER` in `.env` kommt die Anmeldeseite, dann gilt `anna` oder `ben` mit dem Passwort
`probewelt`.

## Regeln

- **Nichts von einer echten Anlage ins Repo:** keine Namen, Adressen, Postleitzahlen, Belege oder
  Bildschirmfotos, auch keine echten Beträge und Rechnungsnummern und keine Sätze aus echten Briefen. Jeder Push ist sofort öffentlich. Beispiele kommen aus der
  Probewelt (`app/werkzeuge/probewelt/`).
- **Nichts auf einen Haushalt zuschneiden:** Wie Typen und Felder in Paperless heißen, wissen nur
  `arten.ts` und die Umgebung. Kein Name eines Typs, Felds oder Tags an anderer Stelle im Code.
- **Nicht raten.** Was die KI findet, gilt erst, wenn `lesen/pruefen.ts` es am Text
  bestätigt. Im Zweifel „bitte ansehen“, nie eine falsche Aufgabe.
- Nach einer Änderung an `lesen/` den Lesetest an einem echten Bestand laufen lassen
  ([docs/betrieb.md](docs/betrieb.md)).
- Paperless wird nur über `lib/server/paperless.ts` angesprochen und nur gezielt
  geändert (einzelnes Tag, einzelnes Feld), nie ein ganzes Dokument überschrieben.
- Listen, Zahlen und Namen kommen aus `register.ts › sichtbare`, damit niemand etwas von einem fremden Dokument erfährt.
- Styr wird nur über `lib/server/styr.ts` angesprochen, beim Anklopfen auch über `klopfen.ts`, und bekommt nie Preise, Titel oder das Dokument.
- `lib/nachbar.ts`, `lib/server/klopfen.ts`, `lib/server/kurz.ts` und ihre Tests (`nachbar.test.ts`, `klopfen_gemeinsam.ts`) sind in Kvit,
  Pleje, Styr und Vink dieselben Dateien: immer in allen vieren ändern. Was hier anders ist, steht in `klopfen_hier.ts`.
- Gehört ein Dokument in Paperless jemandem, sieht es nur diese Person (`darf_sehen`).
- Schema ändern: `schema.ts`, dann `npm run db:generate`, das SQL lesen. Eingespielte
  Migrationen nie ändern.
- Bezeichner, Kommentare, Oberfläche und Doku sind deutsch. Kommentare sagen, was gilt
  und warum.
- Beim Entwickeln `ANTHROPIC_BASE_URL` und `ANTHROPIC_AUTH_TOKEN` aus der Umgebung
  nehmen, sonst gehen Anfragen an die falsche Stelle.
