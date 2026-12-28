# Betrieb

Kvit besteht aus zwei Containern, der App und einer PostgreSQL-Datenbank, und braucht ein
Paperless-ngx ab 3.1, das schon läuft. Das Abbild `ghcr.io/bryggers/kvit` gibt es für amd64 und arm64.

## Einrichten

Voraussetzung ist Docker mit Compose ab 2.24.

```sh
mkdir kvit && cd kvit
curl -LO https://raw.githubusercontent.com/bryggers/kvit/main/docker/docker-compose.yml
curl -L -o .env https://raw.githubusercontent.com/bryggers/kvit/main/app/.env.example && chmod 600 .env
docker compose up -d    # erst .env ausfüllen
```

In `.env` gehören drei Angaben, die Vorlage sagt, wohin:

| Variable | Was |
|---|---|
| `ORIGIN` | Adresse, unter der man Kvit im Browser öffnet, mit Port und ohne Schrägstrich am Ende. Stimmt sie nicht, lassen sich keine Formulare abschicken |
| `PAPERLESS_URL` | Adresse von Paperless, wie Kvit sie erreicht. Auf demselben Rechner auch `http://host.docker.internal:8000`, dann mit `PAPERLESS_LINK` für den Browser |
| `PAPERLESS_TOKEN` | API-Token aus dem Profil eines Kontos, das alle Dokumente sehen und ändern darf, auch fremde. Am einfachsten ein Superuser, am besten ein eigenes Konto „kvit“: Dann steht im Verlauf eines Dokuments, was die App geändert hat |

Mit `PAPERLESS_NUR_LESEN=an` ändert Kvit dort nichts, zum Ausprobieren.

Hat das Konto weniger Rechte, sagt Kvit beim Einrichten, wenn etwas Nötiges fehlt. Ohne `add_document`, `delete_document`, `add_tag` und
`add_correspondent` läuft es, nur lässt sich dann nichts hinzufügen, wegwerfen oder neu anlegen. Ohne `add_customfield` müssen die Felder
„Betrag“, „Fällig am“ und „Erledigt am“ schon da sein, sonst stehen diese Angaben nur in Kvit.

Passwort der Datenbank und VAPID-Schlüssel entstehen beim ersten Start im Volume `kvit_geheim`.
Mit eigener Datenbank `DATABASE_URL` setzen und den Dienst `db` samt `depends_on` aus der
Compose-Datei nehmen; getestet ist PostgreSQL 18.

## Paperless zieht um oder bekommt einen neuen Token

Das geht in der App: Einstellungen › Verbindungen › Paperless. Ändern kann es, wer in Paperless Superuser ist, Kvit erkennt
das am Benutzernamen. Gesichert wird erst, wenn Paperless damit antwortet und dort dieselben Dokumente liegen wie bisher.
Abgelehnt werden:

- **ein anderes Paperless,** denn Haken und Erledigtes passten dort nicht. Wer wirklich wechselt, fängt mit einer leeren
  Datenbank an.
- **eine ältere Kopie,** etwa eine Rücksicherung oder ein Export, nach dem noch etwas dazukam. Was dort fehlt, vergäße Kvit samt
  allem Offenen.

Was in der App steht, geht vor, bis sich in der `.env` etwas ändert: Eine neue `PAPERLESS_URL` gilt samt Token und Link von
dort, ein neuer `PAPERLESS_TOKEN` oder `PAPERLESS_LINK` für sich allein. Welche Dokumente dort liegen, prüft Kvit dabei nicht.
Das ist auch der Weg, wenn eine ältere Kopie genügen muss oder niemand mehr in die App kommt. Steht in der `.env` schon das
Richtige, setzt man die App darauf zurück:

```sh
docker compose exec db psql -U kvit -d kvit -c "delete from zugang where dienst = 'paperless'"
docker compose restart kvit
```

Ohne `where` wäre auch die Verbindung zu Styr weg, sie steht in derselben Tabelle.

Im Tailscale-Beispiel heißt der Dienst `kvit-db`.

## HTTPS

Browser erlauben Mitteilungen und Apps auf dem Home-Bildschirm nur über HTTPS. Kvit selbst
spricht HTTP und gehört deshalb hinter einen Proxy, etwa Caddy oder Traefik. `ORIGIN` ist dann die
Adresse mit `https://`. Damit die Bremse beim Anmelden das richtige Gerät zählt, dazu
`ADDRESS_HEADER=X-Forwarded-For`. Mit Tailscale geht es ohne Proxy:
[docker/beispiele/tailscale](../docker/beispiele/tailscale/LIESMICH.md).

Auf dem iPhone muss Kvit auf dem Home-Bildschirm liegen, das will Apple so.

**Ein dauerhaft dunkles Symbol** gibt es auf Wunsch. Öffne in Safari die Adresse von Kvit
mit `/dunkel/farbe.html` am Ende. Prüfe das farbige Symbol und tippe auf
**Teilen › Zum Home-Bildschirm**. Dieser Eintrag bleibt auch im hellen Stil dunkel.
Dein bisheriger Eintrag bleibt erhalten. Prüfe Anmeldung und Mitteilungen im neuen Eintrag.

Beim Hinzufügen nimmt Kvit bis zu 64 MB auf einmal an (`BODY_SIZE_LIMIT`). Ein Proxy davor muss das auch durchlassen, bei nginx
mit `client_max_body_size 64m`.

## Anmeldung

**Ohne weitere Angaben** meldet man sich mit dem Konto aus Paperless an. Eigene Passwörter hat Kvit
nicht, es fragt jedes Mal dort nach und merkt sich nur, wer es war.

- Hinein kommt, wer in Paperless Dokumente ansehen darf. Ein zweiter Faktor gilt auch hier.
- Nach fünf falschen Versuchen ist 15 Minuten Pause, danach jeweils doppelt so lange.
- Wer in Paperless gesperrt oder gelöscht wird, ist nach wenigen Minuten auch hier abgemeldet und
  bekommt keine Mitteilungen mehr.

**Mit OpenID Connect**, etwa Authentik, Keycloak oder Pocket ID: beim Anbieter einen Client anlegen,
Redirect-URI `<ORIGIN>/anmelden/rueckruf`, und `OIDC_ISSUER` und `OIDC_CLIENT_ID` setzen. Dann gilt
nur noch dieser Weg.

- Hinein kommt, wen der Anbieter durchlässt. `OIDC_GRUPPEN` lässt nur bestimmte Gruppen herein.
- Die Benutzernamen müssen dieselben sein wie in Paperless, sonst fehlt, was dort jemandem gehört.
- Wer beim Anbieter gesperrt wird, bleibt in Kvit angemeldet, bis die Sitzung nach 90 Tagen ohne
  Benutzung endet.

Beim Wechsel von einem Weg zum anderen bleiben die Haken erhalten, solange der Benutzername gleich
ist. Alle melden sich neu an und schalten die Mitteilungen auf ihren Geräten wieder ein.

**Wer was sieht:** alles, was in Paperless niemandem gehört, dazu das Eigene. Dass jemand ein
einzelnes Dokument dort für andere freigegeben hat, beachtet Kvit nicht.

## Dokumenttypen und Zusatzfelder

Kvit kommt mit den Typen aus, die es in Paperless vorfindet. Rechnungen, Belege, Briefe, Verträge und
Lohn erkennt es an den üblichen Namen, auch in der Mehrzahl und auf Englisch
([arten.ts](../app/src/lib/server/arten.ts)). Unter „Ausgaben“ zählen nur Rechnungen und Belege. Wer keine Typen
vergibt, sieht dort nichts.

**Vertrauliches:** Steckt im Namen des Typs Lohn, Gehalt, Bezüge, Payslip oder Ähnliches, geht das
Dokument nicht an die KI und steht nie mit Betrag in einer Zeile oder Mitteilung. Dasselbe gilt für
Typen, deren Namen das Konto von Kvit in Paperless nicht lesen darf. `KI_OHNE` nennt weitere Typen, etwa `Arztbrief,Kontoauszug`. Beides hängt am Typ:
Ein Dokument ohne Typ geht hinaus.

**Zusatzfelder:** Kvit führt in Paperless Betrag, Fällig am und Erledigt am und legt sie an, wenn sie
fehlen. Wer solche Felder schon hat, nennt sie mit `FELD_BETRAG`, `FELD_FAELLIG` und `FELD_ERLEDIGT`;
`aus` lässt eins weg. Der Betrag muss den Datentyp Geldbetrag haben, die anderen Datum.

Alle Variablen stehen in [app/.env.example](../app/.env.example), mit Erklärung in
[app/src/env.ts](../app/src/env.ts).

## Kassenbons in den Vorrat (Styr)

Wer [Styr](https://github.com/sty-re/styr) betreibt, kann Kassenbons damit in den Vorrat räumen. Es braucht dafür eine Fassung, die
Kassenbons kennt, das prüft Kvit beim Verbinden.

Unterscheiden sich die Adressen nur im Namen, etwa `kvit.example.net` und `styr.example.net`, finden sich die beiden selbst:

1. In Kvit in die Einstellungen, dort steht Styr unter „Gefunden“. „Verbinden“ antippen, Kvit zeigt eine Zahl. Das kann, wer in Paperless
   Superuser ist.
2. Styr fragt nach, auch mit einer Mitteilung. Steht dort dieselbe Zahl, „Erlauben“ antippen.

Aus Styr geht es genauso (Einstellungen › Verbindungen). Die Adresse steht dabei: Verbinde und erlaube nur, was du kennst. Der Schlüssel,
den Kvit so bekommt, öffnet in Styr nur die Kassenbons.

Fehlt „Gefunden“, läuft eine der beiden unter einer IP-Adresse, die Namen passen nicht zusammen, oder die Server erreichen sich nicht, auch
aus dem Container. Sehen sie sich unter einer anderen Adresse als der Browser, hilft `EIGENE_ADRESSE` in der `.env`, etwa
`http://kvit:3000`: Kvit sucht dann auch unter `http://styr:3000`. Sonst geht es von Hand:

1. In Styr unter Einstellungen › Siri und Kurzbefehle einen Schlüssel anlegen, Name „Kvit“, Bereich „Haushalt (API v1)“.
2. In Kvit unter Einstellungen › Verbindungen › Styr Adresse und Schlüssel eintragen. Steht Styr schon unter „Gefunden“, führt „Andere
   Adresse …“ dorthin.

Danach liest Kvit neue Bons und die der letzten sieben Tage. **Dafür geht das Bild des Bons an die Claude-API**, dazu die Namen der
Lebensmittel aus Styr. Ein gewöhnlicher Bon kostet rund 0,3 US-Cent, einer mit neunzig Zeilen gut einen. An Styr gehen Laden, Tag, Artikel
und Mengen, keine Preise.

Trennen lässt es sich auf beiden Seiten. Was eingeräumt ist, bleibt in Styr. Wer bisher einen kopierten Schlüssel hat, bekommt den engeren,
wenn er trennt und neu anklopft.

## Aktualisieren

```sh
docker compose pull && docker compose up -d
```

Migrationen laufen beim Start. Vorher sichern. Wer bei einer bestimmten Fassung bleiben will, trägt sie in `.env`
ein, etwa `KVIT_IMAGE=ghcr.io/bryggers/kvit:0.7`. Selbst gebaut geht auch: im geklonten Repo
`docker build -t kvit:lokal app`, dann `KVIT_IMAGE=kvit:lokal`.

## Sicherung

[backup_run.sh](../docker/sicherung/backup_run.sh) legt einen Dump der Datenbank, die Geheimnisse und
`.env` ab, 30 Tage lang. Einmal neben die Compose-Datei legen, hier unter `/opt/kvit`, dann per Cron:

```
10 3 * * * root KVIT_DIR=/opt/kvit KVIT_BACKUP_ZIEL=/backup/kvit /opt/kvit/backup_run.sh
```

Die Dokumente selbst liegen in Paperless. In Kvit steht, was gelesen, abgehakt und überwiesen ist, und
das bleibt, bis jemand das Dokument in Paperless löscht: nicht einmal 1 KB je Dokument, 3 MB für 3.000.
Zurückspielen auf einem leeren Rechner, im Ordner mit der Compose-Datei und mit der gesicherten `.env`:

```sh
docker compose run --rm -T --no-deps --user root --entrypoint tar kvit xzf - -C / < geheim-….tar.gz
docker compose up -d --wait db
gunzip -c kvit-db-….sql.gz | docker compose exec -T db psql -q -U kvit -d kvit
docker compose up -d
```

Im Tailscale-Beispiel heißen Dienste und Ordner anders, dort steht es
[eigens](../docker/beispiele/tailscale/LIESMICH.md#sicherung).

## Überwachen

`METRIK_URL` schickt jede Minute Zahlen, etwa an VictoriaMetrics. Prometheus holt dieselben unter
`/metrics`, sobald `METRIK_SCHLUESSEL` gesetzt ist:

```yaml
scrape_configs:
  - job_name: kvit
    authorization: { credentials: SCHLUESSEL }
    static_configs:
      - targets: ['kvit.example.org']
    scheme: https
```

Wichtig ist `kvit_paperless_zeitstempel`: Steht er länger als eine Stunde, kommt nichts Neues an, ohne
dass es jemand merkt. `kvit_dokumente{stand="ungelesen"}` über null heißt meist, dass der Schlüssel für
die Claude-API nicht mehr gilt oder das Guthaben leer ist. `/gesundheit` antwortet mit `ok`, solange
Server und Datenbank laufen.

## Lesetest

Liest einen echten Bestand, ohne etwas zu ändern, und vergleicht mit Beträgen in den Titeln:

```sh
docker build --target quellen -t kvit:pruefen app
docker run --rm --env-file docker/.env -e AB=2025-01-01 -e ZIEL=/pruefung/alle.json \
  -v "$PWD/pruefung:/pruefung" kvit:pruefen npm run lesen
```

Adresse und Token nimmt er aus der `.env`, nicht aus der App. `WER=anna` nimmt dazu, was in Paperless Anna gehört. `ZUGLEICH` höchstens 6: Bei 16 greift das
Minutenlimit der Claude-API. Das Ergebnis enthält private Daten, danach löschen.

**Kassenbons** liest ein eigener Lauf aus einem Ordner mit Fotos oder PDFs, ohne Paperless und ohne Styr. Neben jeder Datei liegt
danach, was gelesen wurde. `namen.txt` ist freiwillig und nennt je Zeile ein Lebensmittel, wie es in Styr heißt:

```sh
docker run --rm --env-file docker/.env -e BONS=/pruefung/bons -e BEKANNT=/pruefung/namen.txt \
  -v "$PWD/pruefung:/pruefung" kvit:pruefen npx vitest run --config werkzeuge/lesen-pruefen/bons.config.ts
```
