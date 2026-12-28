# Lizenzen

Kvit steht unter der **GNU Affero General Public License 3.0 oder später**
(`AGPL-3.0-or-later`, Text in [LICENSE](../LICENSE), Feld `license` in
`app/package.json`). Wer Kvit verändert und anderen über das Netz anbietet,
muss ihnen den Quelltext seiner Fassung geben.

Geprüft am 2026-12-28.

## Aus den Schwester-Apps übernommen

Rahmen, Leiste, Blätter, Anmeldung und Mitteilungen stammen aus
[Vink](https://github.com/bryggers/vink), manches davon ursprünglich aus
[Styr](https://github.com/sty-re/styr) und
[Pleje](https://github.com/bryggers/pleje). Alle drei stehen ebenfalls unter
AGPL-3.0-or-later.

## Abhängigkeiten

Aus `app/package-lock.json` (Feld `license` je Paket), getrennt nach dem, was
der Server zur Laufzeit braucht, und dem, was nur zum Bauen und Testen dient:

| Lizenz | Laufzeit (49) | Bauen und Testen (192) |
|---|---|---|
| MIT | 35, darunter `xmlchars`, `openid-client`, `zod`, `qrcode-generator` und `@napi-rs/canvas` mit seinen Plattform-Paketen | 163 |
| Apache-2.0 | 7: `jsqr`, `pdfjs-dist`, `@anthropic-ai/sdk`, `drizzle-orm`, `@electric-sql/pglite`, `@opentelemetry/api`, `ecdsa-sig-formatter` | 14 |
| MPL-2.0 | 1: `web-push` | 12: `lightningcss` mit seinen Plattform-Paketen |
| ISC | 3: `saxes`, `inherits`, `minimalistic-assert` | 1: `picocolors` |
| BSD-3-Clause | 1: `buffer-equal-constant-time` | 2: `source-map`, `source-map-js` |
| Unlicense | 2: `postgres`, `fast-sha256` | – |

- MIT, ISC, BSD und Unlicense sind freizügig und mit der AGPL verträglich.
- Apache-2.0 ist mit der AGPL ab Version 3 verträglich.
- MPL-2.0 gilt je Datei und erlaubt die Verbindung mit GPL-Lizenzen
  (Abschnitt 3.3). Änderungen an Dateien von `web-push` selbst blieben
  MPL-2.0.

Im Browser landen über das Bundle nur `svelte` und `@sveltejs/kit`, beide MIT.

Die Abbilder darunter, `node:26-alpine` und `postgres:18-alpine`, bringen ihre
eigenen Lizenzen mit und sind mit Kvit nicht verbunden.

**Zwei Pakete bringen Fremdes mit:**

- `pdfjs-dist` enthält Schriften und Decoder als eigene Dateien, jeweils mit
  Lizenztext daneben: Foxit-Schriften und JBIG2 aus PDFium (BSD), Liberation
  (GPL 2.0 mit Ausnahme für eingebettete Schriften), CMaps von Adobe (BSD),
  OpenJPEG (BSD), qcms und QuickJS (MIT), ein Farbprofil (CC0). Die Schriften
  braucht Kvit nur für PDFs, die ihre eigenen nicht mitbringen.
- `@napi-rs/canvas` enthält Skia (BSD).

Neu prüfen, wenn eine Abhängigkeit dazukommt:

```sh
cd app
node -e "const l=require('./package-lock.json');const z={};for(const[k,p]of Object.entries(l.packages))if(k){const a=(p.dev?'dev ':'prod ')+(p.license||'UNBEKANNT');z[a]=(z[a]||0)+1}console.log(z)"
```

## Symbole und Bilder

- **Symbole der Oberfläche:** [Framework7 Icons](https://github.com/framework7io/framework7-icons)
  v5.0.5, © 2016 Vladimir Kharlampidi, MIT. `app/werkzeuge/symbole.ts`
  übernimmt nur die Pfade der benutzten Symbole nach
  `app/src/lib/symbole.ts`; der Lizenztext steht im Kopf dieser Datei und
  muss dort bleiben.
- **App-Symbol** (`app/static/symbol*.png`, `symbol.svg`): selbst gezeichnet.
- **Startbilder** (`app/static/start/`): erzeugt von
  `app/werkzeuge/startbilder-erzeugen.py`, nur Flächen.
- **Bildschirmfotos** (`docs/bilder/`): alle Namen, Beträge und Kontonummern
  darauf sind erfunden.
