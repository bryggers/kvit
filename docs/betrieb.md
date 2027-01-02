# Betrieb

Kvit besteht aus drei Containern für App, PostgreSQL und Sicherung, und braucht ein
Paperless-ngx ab 3.1, das schon läuft. Das Abbild `ghcr.io/bryggers/kvit` gibt es für amd64 und arm64.

## Einrichten

Du brauchst ein Linux mit 64 Bit, Docker Engine ab 24 und Compose ab 2.20.
`docker version` und `docker compose version` zeigen beide. Fehlt ein Befehl oder
ist eine Fassung zu alt, nimm Docker aus dem
[Paketverzeichnis von Docker](https://docs.docker.com/engine/install/). Das Snap-Paket, das Ubuntu
beim Installieren anbietet, findet die Dateien nur im eigenen Home-Ordner. Woanders
heißt es „no configuration file provided: not found“. Statt der
Befehlszeile gehen auch [Portainer oder Dockge](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#mit-portainer-oder-dockge).
Für große PDFs braucht Kvit kurz bis zu 500 MB Arbeitsspeicher, zusätzlich zu Paperless.

```sh
mkdir -p kvit/sicherungen && cd kvit
curl -LO https://raw.githubusercontent.com/bryggers/kvit/main/docker/docker-compose.yml
curl -L -o .env https://raw.githubusercontent.com/bryggers/kvit/main/app/.env.example && chmod 600 .env
sed -i 's|^ORIGIN=.*|ORIGIN=http://192.168.1.20:3400|' .env   # Adresse dieses Rechners
docker compose up -d --wait
```

**Der Eingang.** Was schon in Paperless liegt, meldet Kvit nicht nach. Nur was dort noch das Eingangs-Tag hat, liest es gleich
nach dem Verbinden und stellt es still unter „Neu“. Trägt dort fast alles noch das Tag, weil es nie jemand wegnimmt, entferne
es vorher: in der Liste von Paperless alle auswählen und unter „Tags“ das Eingangs-Tag abwählen. Lass es an allem, was
noch offen ist: Was das Tag nicht hat, liest Kvit nicht. Bleibt es überall, liest Kvit jedes
einzelne, tausend in etwa einer Stunde, und alle stehen unter „Neu“.

Lass bei der ersten Einrichtung `PAPERLESS_URL` und `PAPERLESS_TOKEN` leer. Öffne den Link aus
`docker compose exec kvit cat /tmp/kvit-einrichten` nur selbst. Wer den Link hat, kann das Archiv festlegen.
Unter `http://` gehen der Token und später dein Paperless-Passwort unverschlüsselt durchs Heimnetz. Sind dort auch fremde
Geräte, richte zuerst [HTTPS](#https) ein.
Der Link gilt bis zur ersten erfolgreichen Prüfung oder bis zum Neustart. Dann gibt es auf einer leeren Installation
einen neuen.

**Das Konto für Kvit.** Lege in Paperless unter „Benutzer & Gruppen“ ein eigenes Konto „kvit“ an.
Für „Nur lesen“ lässt du „Superuser“ aus.

- Zum Lesen braucht es `view_document`, `view_correspondent`, `view_documenttype`, `view_tag`,
  `view_customfield`, `view_user`, `view_paperlesstask` und `view_uisettings`.
- Gib alle vorhandenen Dokumente für „kvit“ zum Lesen frei. Ergänze die bisherigen Freigaben und lass die Besitzer stehen.
  Richte für neue Dokumente einen Arbeitsablauf in Paperless ein, der diese Lesefreigabe beim Hinzufügen erteilt.

In Kvit sieht jede Person weiterhin nur eigene Belege und solche ohne Besitzer. Entziehst du „kvit“ die Freigabe
für einen privaten Beleg oder löschst du ihn, verschwindet er beim nächsten erfolgreichen Abgleich.
Kvit behält die lokalen Angaben und Haken in seiner Datenbank. Gibt Paperless denselben Beleg wieder frei,
sind sie wieder da. Bei einem Ausfall bleibt der letzte Stand sichtbar.

Melde dich in Paperless mit dem Konto für Kvit an und öffne oben rechts unter dem Namen „Mein Profil“.
Ist das Feld „API-Authentifizierungstoken“ leer, klicke auf den runden Pfeil daneben und bestätige mit „Ja“.
Kopiere den Token. Wenn du einen vorhandenen Token ersetzt, verliert der bisherige seine Gültigkeit.

**Die Adresse** muss vom Kvit-Container aus erreichbar sein. Nimm zum Beispiel
die Adresse, mit der du Paperless auf dem Handy öffnest. Ein mitkopiertes
`/dashboard` am Ende darf stehen bleiben. In Docker verweist `localhost` auf
Kvit selbst, auch wenn beide Apps auf demselben Rechner laufen.

Nutzt Kvit intern eine andere Adresse wie `http://host.docker.internal:8000`, trägst du danach unter
Einstellungen › Verbindungen › Paperless bei „Im Browser“ die Adresse ein, unter der du Paperless selbst öffnest. Sonst
führt der Knopf „Paperless“ an einem Beleg ins Leere.

Unter Home Assistant erkennt Kvit die Paperless-App auf demselben Gerät. Ohne eigenen Paperless-Port öffnet „Original“
die hochgeladene Datei über deine Kvit-Anmeldung. Bei einem freigegebenen Port führt „Paperless“ im Heimnetz zum
Dokument in Paperless. Eine eigene Adresse unter „Im Browser“ hat Vorrang.

Hat dein Paperless eine `PAPERLESS_URL`, etwa weil ein Proxy davor steht, nimmt es Anfragen nur noch unter deren Namen an, und
Kvit sagt das beim Einrichten. Dann gehört in die Datei `docker-compose.env` von Paperless die Zeile
`PAPERLESS_ALLOWED_HOSTS=localhost,host.docker.internal`, und dort führst du `docker compose up -d` aus.

Kvit speichert den Zugang und die Wahl „Nur lesen“ in der Datenbank. Schütze deshalb auch die Sicherungen.

„Nur lesen“ ist anfangs eingeschaltet. Kvit lässt das Archiv unverändert. Du kannst weiterhin
Belege ansehen, teilen und abhaken. Bei Belegen, die Kvit selbst führt, kannst du auch Betrag und
Fälligkeit in Kvit berichtigen. Bei älteren Archivbelegen bleibt der Betrag schreibgeschützt.
„Nur lesen“ gilt für Paperless. Wenn du einen Kassenbon einräumst, kann Kvit in Styr
den Vorrat ändern und Gekauftes von der Einkaufsliste nehmen.

Für Änderungen braucht das Konto zusätzlich `change_document` und Schreibzugriff auf die Belege. Dann in `.env` ausdrücklich
`PAPERLESS_NUR_LESEN=aus` setzen und `docker compose up -d` ausführen. Die Einstellung in der Datei hat Vorrang.
Was Kvit bis dahin gelesen oder abgehakt hat, trägt es in Paperless nicht nach.

Wer den Zugang in `.env` einträgt, lässt die Einrichtung in der App aus. Dabei gelten diese Angaben:

| Variable | Was |
|---|---|
| `ORIGIN` | Adresse, unter der man Kvit im Browser öffnet, mit Port und ohne Schrägstrich am Ende. Stimmt sie nicht, lassen sich keine Formulare abschicken |
| `PAPERLESS_URL` | Adresse von Paperless, wie Kvit sie erreicht. Auf demselben Rechner auch `http://host.docker.internal:8000`, dann mit `PAPERLESS_LINK` für den Browser |
| `PAPERLESS_TOKEN` | API-Token aus dem Profil des Kontos für Kvit |
| `PAPERLESS_NUR_LESEN` | `an` lässt Paperless unverändert. `aus` erlaubt Änderungen. Ohne Angabe gilt die Wahl aus der App. Ohne Einrichtung in der App musst du den Lesemodus ausdrücklich einschalten |

Im Schreibmodus weist Kvit bei einem Konto ohne Superuser-Rechte auf mögliche fehlende Freigaben hin.
Ohne `add_document`, `delete_document`, `add_tag` und `add_correspondent` lässt sich nichts hinzufügen,
wegwerfen oder neu anlegen. Ohne `add_customfield` müssen die Felder „Betrag“, „Fällig am“ und „Erledigt am“
schon da sein, sonst stehen diese Angaben nur in Kvit.

Passwort der Datenbank und VAPID-Schlüssel entstehen beim ersten Start im Volume `kvit_geheim`. Geht dabei der Rechner aus und
Kvit kommt danach nicht hoch, führst du `docker compose up -d` noch einmal aus. Hilft das nicht, startest du den Rechner
neu und versuchst es wieder. Bringt auch das nichts, fängst du mit `docker compose down -v` von vorn an. Das löscht alles,
was schon in Kvit steht.
Mit eigener Datenbank `DATABASE_URL` setzen und die Dienste `db` und `sicherung` samt `depends_on` aus der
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
docker compose exec -T db psql -U kvit -d kvit -c "delete from zugang where dienst = 'paperless'" &&
docker compose restart kvit
```

Ohne `where` wäre auch die Verbindung zu Styr weg, sie steht in derselben Tabelle.

Im alten Aufbau mit `kvit-ts` heißt der Dienst `kvit-db`.

## HTTPS

Browser erlauben Mitteilungen und Apps auf dem Home-Bildschirm nur über HTTPS. Kvit selbst
spricht HTTP und gehört deshalb hinter einen Proxy, etwa Caddy oder Traefik. `ORIGIN` ist dann die
Adresse mit `https://`. Damit die Bremse beim Anmelden das richtige Gerät zählt, dazu
`ADDRESS_HEADER=X-Forwarded-For`. Läuft der Proxy auf demselben Rechner, auch `KVIT_PORT=127.0.0.1:3400`: Sonst käme man
im Heimnetz an ihm vorbei und könnte sich jede Adresse ausdenken. Mit Tailscale geht es ohne Proxy:
[docker/beispiele/tailscale](../docker/beispiele/tailscale/LIESMICH.md).

**Proxy in einem Container:** Er leitet an `http://kvit:3000` weiter und braucht dafür Kvits Docker-Netz. Das kommt in
seine Compose-Datei, bei Caddy so:

```yaml
services:
  caddy:
    networks: [default, kvit_default]
networks:
  kvit_default:
    external: true
```

Die Zeile mit `KVIT_PORT` bleibt auch dann stehen, sonst ist der Port im ganzen Heimnetz offen.

**Nur im Heimnetz:** Zeigt der Name auf eine Adresse wie `192.168.1.20`, bekommt der Proxy das Zertifikat nur über die
[DNS-Challenge](https://caddyserver.com/docs/automatic-https#dns-challenge), denn von außen ist der Rechner nicht zu
erreichen. Eine FRITZ!Box verwirft solche Namen ab Werk, und im WLAN findet kein Gerät Kvit. Trag den ganzen Namen dort
unter **Heimnetz › Netzwerk › Netzwerkeinstellungen** beim DNS-Rebind-Schutz als Ausnahme ein. Je nach FRITZ!OS steckt
der hinter „weitere Einstellungen“ oder „Erweiterte Netzwerkeinstellungen ändern“.

Auf dem iPhone muss Kvit auf dem Home-Bildschirm liegen, das will Apple so.

**Ein dauerhaft dunkles Symbol** gibt es auf Wunsch. Öffne in Safari die Adresse von Kvit
mit `/dunkel/farbe.html` am Ende. Prüfe das farbige Symbol und tippe auf
**Teilen › Zum Home-Bildschirm**. Dieser Eintrag bleibt auch im hellen Stil dunkel.
Dein bisheriger Eintrag bleibt erhalten. Prüfe Anmeldung und Mitteilungen im neuen Eintrag.

Beim Hinzufügen nimmt Kvit bis zu 64 MB auf einmal an (`BODY_SIZE_LIMIT`). Ein Proxy davor muss das auch durchlassen, bei nginx
mit `client_max_body_size 64m`. Traefik bricht nach 60 Sekunden ab, das trifft große PDFs über eine langsame Leitung.
Mehr Zeit gibt `--entrypoints.websecure.transport.respondingtimeouts.readtimeout=10m`, mit dem Namen deines Entrypoints
statt `websecure`.

## Anmeldung

**Ohne weitere Angaben** meldet man sich mit dem Konto aus Paperless an. Eigene Passwörter hat Kvit
nicht, es fragt jedes Mal dort nach und merkt sich nur, wer es war.

- Dein persönliches Konto braucht unter **Benutzer & Gruppen › Berechtigungen** in der Spalte **Anzeigen** zwei Haken,
  bei **Document** und **UISettings**. Damit kann Kvit die Dokumente und die Kontoeinstellungen lesen.
  Die Rechte können auch aus einer Gruppe kommen. Ein zweiter Faktor gilt auch hier.
- Nach fünf falschen Versuchen von einem Gerät ist dort 15 Minuten Pause, danach jeweils doppelt so lange.
- Wer in Paperless gesperrt oder gelöscht wird, ist nach wenigen Minuten auch hier abgemeldet und
  bekommt keine Mitteilungen mehr.
- Ein neues Passwort in Paperless meldet hier niemanden ab. Kannte es jemand, oder ist ein Telefon
  weg, melde das Konto in Kvit unter **Einstellungen › Konto › Auf allen Geräten abmelden** ab.
  Das beendet alle Kvit-Sitzungen dieses Kontos und schaltet seine Mitteilungen aus. Schalte sie
  danach auf den Geräten wieder ein, die du weiter nutzt, und wähle bei „Was du mitbekommst“ wieder
  „Jedes neue Dokument“, wenn du das hattest. Bei OpenID Connect bleibt die Anmeldung beim Anbieter
  bestehen.

**Mit OpenID Connect**, etwa Authentik, Authelia, Keycloak oder Pocket ID: beim Anbieter einen Client
anlegen, Redirect-URI `<ORIGIN>/anmelden/rueckruf`, und `OIDC_ISSUER`, `OIDC_CLIENT_ID` und
`OIDC_CLIENT_SECRET` setzen. Erlaube dem Client die Scopes `openid`, `profile`, `email` und
`offline_access`, für `OIDC_GRUPPEN` auch `groups`. Dann gilt nur noch dieser Weg.

- Hinein kommt, wen der Anbieter durchlässt, und jeder davon sieht alle Belege, die in Paperless
  niemandem gehören. Nimm deshalb einen eigenen Anbieter, nie einen, bei dem sich jeder anmelden
  kann, etwa Google.
- `OIDC_GRUPPEN` lässt nur bestimmte Gruppen herein. Fällt jemand dort heraus, ist er am nächsten Tag
  auch hier abgemeldet. Dafür muss der Client `offline_access` dürfen, sonst erfährt Kvit nichts davon.
- Die Benutzernamen müssen dieselben sein wie in Paperless, sonst fehlt, was dort jemandem gehört.
- Am Benutzernamen hängt auch, wessen Belege jemand sieht. Beim Anbieter darf ihn deshalb niemand
  selbst ändern können. In Pocket ID geht das ab Werk, abschalten lässt es sich dort in den
  Einstellungen oder mit `ALLOW_OWN_ACCOUNT_EDIT=false`. Kvit bleibt beim Namen von der ersten
  Anmeldung, solange es das Konto in Paperless gibt.
- Zieht jemand aus, schalte sein Konto in Paperless ab („Aktiv“). Nach wenigen Minuten ist er auch hier
  abgemeldet und bekommt keine Mitteilungen mehr. Sperrst du ihn nur beim Anbieter, bleibt er in Kvit
  angemeldet, bis die Sitzung nach 90 Tagen ohne Benutzung endet. Umgekehrt heißt das: Wer Kvit
  benutzt, braucht ein aktives Konto in Paperless, falls er dort eins hat.
- **Abmelden** gilt nur für Kvit. Beim Anbieter bleibst du angemeldet, und wer Kvit auf diesem Gerät
  wieder öffnet, ist je nach Anbieter ohne Passwort als du drin.

Hat die Person in Paperless kein Konto, sperrst du sie beim Anbieter und meldest sie hier von Hand ab,
`ben` vorher anpassen:

```sh
docker compose exec -T db psql -U kvit -d kvit -c "
with p as (select id from benutzer where lower(benutzername) = lower('ben')),
s as (delete from sitzung where benutzer_id in (select id from p))
delete from push_anmeldung where benutzer_id in (select id from p)" &&
docker compose restart kvit
```

Heißt jemand beim Anbieter jetzt wie ein Superuser in Paperless, bleibt Kvit beim alten Namen. Stimmt
der neue, trägst du ihn selbst ein, beide Namen vorher anpassen:

```sh
docker compose exec -T db psql -U kvit -d kvit -c "
update benutzer set benutzername = 'anna' where lower(benutzername) = lower('anna.muster')"
```

Beim Wechsel von einem Weg zum anderen bleiben die Haken erhalten, solange der Benutzername gleich
ist. Alle melden sich neu an und schalten die Mitteilungen auf ihren Geräten wieder ein.

**Eigene Zertifizierungsstelle:** Kommen die Zertifikate im Haus aus einer eigenen Stelle, etwa von Caddy mit `tls internal`,
kennt Kvit sie nicht und erreicht nichts, was dahinter liegt: Paperless, Styr und den Anbieter
für die Anmeldung. Lege ihr Stammzertifikat als `ca.crt` neben die Compose-Datei (bei Caddy
liegt es unter `/data/caddy/pki/authorities/local/root.crt`) und führe dort aus:

```sh
chmod 644 ca.crt
docker compose cp ca.crt kvit:/geheim/ca.crt
printf '\nNODE_EXTRA_CA_CERTS=/geheim/ca.crt\n' >> .env
docker compose up -d
```

Die Sicherung spielt `ca.crt` nicht zurück. Nach einem Umzug auf einen neuen Rechner führst du
dort die Zeile mit `docker compose cp` und danach `docker compose restart kvit` noch einmal aus.

**Wer was sieht:** alles, was in Paperless niemandem gehört, dazu das Eigene. Dass jemand ein
einzelnes Dokument dort für andere freigegeben hat, beachtet Kvit nicht. Was jemand in Paperless
hochlädt, gehört dort dieser Person. Soll es die andere auch sehen, leerst du am Dokument unter
„Berechtigungen“ den „Eigentümer“ oder fügst es gleich in Kvit hinzu.

## Dokumenttypen und Zusatzfelder

Kvit kommt mit den Typen aus, die es in Paperless vorfindet. Rechnungen, Belege, Briefe, Verträge und
Lohn erkennt es an den üblichen Namen, auch in der Mehrzahl und auf Englisch
([arten.ts](../app/src/lib/server/arten.ts)). Unter „Ausgaben“ zählen nur Rechnungen und Belege. Wer keine Typen
vergibt, sieht dort nichts. Ein neues Paperless hat noch keine: Leg dort unter „Dokumenttypen“ mindestens
„Rechnung“, „Beleg“ und „Brief“ an und gib sie den Belegen.

**Vertrauliches:** Steckt im Namen des Typs Lohn, Gehalt, Bezüge, Payslip oder Ähnliches, geht das
Dokument nicht an die KI und steht nie mit Betrag in einer Zeile oder Mitteilung. Dasselbe gilt für
Typen, deren Namen das Konto von Kvit in Paperless nicht lesen darf. `KI_OHNE` nennt weitere Typen, etwa `Arztbrief,Kontoauszug`. Beides hängt am Typ:
Ein Dokument ohne Typ geht hinaus.

**Zusatzfelder:** Kvit führt in Paperless Betrag, Fällig am und Erledigt am und legt sie an, wenn sie
fehlen. Wer solche Felder schon hat, nennt sie mit `FELD_BETRAG`, `FELD_FAELLIG` und `FELD_ERLEDIGT`;
`aus` lässt eins weg. Der Betrag muss den Datentyp Geldbetrag haben, die anderen Datum.
Was in Paperless unter „Erledigt am“ ein Datum trägt, gilt auch in Kvit als erledigt, solange
es dort niemand wieder geöffnet hat.

Alle Variablen stehen in [app/.env.example](../app/.env.example), mit Erklärung in
[app/src/env.ts](../app/src/env.ts).

## Lesen mit und ohne KI

**Ohne KI** liest Kvit neben festen Wendungen auch XRechnungen (UBL oder CII als XML) und
ZUGFeRD 2 (Factur-X im Original-PDF). Es zählt der noch offene Betrag. Als Überweisung gilt
nur eine entsprechende Zahlungsanweisung mit gültiger IBAN. Aus Rechnungen mit GiroCode
liest Kvit Betrag, Konto, Empfänger und Zweck. Der Code enthält keine Frist. Die kann Kvit
aus einem Satz wie „Zahlbar bis 02.01.2027“ ergänzen. Prüfe die Angaben vor dem Überweisen.

Dafür muss Paperless das Original zum Herunterladen anbieten. Kvit prüft Dateien bis 32 MiB,
XML bis 4 MiB und sucht GiroCodes auf den ersten beiden Seiten und der letzten Seite.
Bei Widersprüchen bleibt die Überweisung aus. Für Fristen in gewöhnlichen Briefen braucht Kvit eine KI.
Ist [Styr verbunden](#kassenbons-in-den-vorrat-styr), kann Kvit Artikel und Mengen direkt aus dem Text von Paperless lesen.

**Mit KI** bleibt der bisherige Weg über den Dokumenttext erhalten. Wer schon
`ANTHROPIC_API_KEY` eingetragen hat, braucht nichts zu ändern. Sonst wählt man in
`.env` mit `KI_ANBIETER`, wer Dokumente und Bons lesen darf. Was Kvit schon ohne sie gelesen
hat, bleibt, wie es ist. Am Beleg hilft dann „Noch einmal lesen“.

**Nur Bonbilder freigeben.** Setze zusätzlich `KI_NUR_BONS=an`. Dann liest Kvit die Dokumenttexte lokal.
Die [App für Home Assistant](https://github.com/bryggers/kvit-homeassistant/blob/main/kvit/DOCS.md#kassenbons-automatisch-erkennen)
verwendet immer diesen Modus. Sie startet mit **Paperless**. Einen Bildanbieter kannst du in der App-Konfiguration wählen.

| `KI_ANBIETER` | Weitere Angaben | Vorgabe für `KI_MODELL` |
|---|---|---|
| `aus` | Auch ein vorhandener Schlüssel bleibt unbenutzt | – |
| `claude` | `KI_SCHLUESSEL` oder der bisherige `ANTHROPIC_API_KEY` | `claude-haiku-5-5` |
| `openai` | `KI_SCHLUESSEL` für die Responses API | `gpt-6.1-terra` |
| `kompatibel` | `KI_ADRESSE` für Chat Completions, bei Bedarf `KI_SCHLUESSEL` | `qwen3-vl:8b` |

Für Ollama im selben Docker-Netz etwa so, wenn der Dienst `ollama` heißt und das Modell dort installiert ist.

```dotenv
KI_ANBIETER=kompatibel
KI_ADRESSE=http://ollama:11434/v1
KI_MODELL=qwen3-vl:8b-instruct
```

Nimm ein Modell, das nicht erst laut nachdenkt, bei Ollama eins mit `instruct` im Namen. Kvit bittet zwar jeden Server, das zu lassen,
aber nicht jeder hört darauf, und ohne Grafikkarte dauert ein Beleg dann Minuten.

Ollama hat ohne große Grafikkarte nur Platz für 4.096 Token, das sind zwei bis drei Seiten. Ist ein Beleg länger, lässt es den Anfang
still weg und liest nur das Ende. Setze deshalb beim Dienst von Ollama die Umgebungsvariable `OLLAMA_CONTEXT_LENGTH=16384`.

Danach `docker compose up -d`. In den Einstellungen unter „Verbindungen“ steht, wer Belege liest.
Wenn du die KI für Dokumenttexte nutzt, erhält der Anbieter Text, Titel, Art, Datum und Absender der zugelassenen Dokumente.
Für die optionale Bildprüfung muss das Modell Bilder lesen können.

## Home Assistant

Die [Kvit-Integration](https://github.com/bryggers/kvit-homeassistant#integration) funktioniert mit Kvit in Docker und mit der App auf Home Assistant OS. Home Assistant liest einmal pro Minute, wie viele Rechnungen und Antworten offen sind und wann sie fällig werden. Der Kalender fasst alle Fristen eines Tages zusammen.

1. Melde dich in Kvit mit einem Konto an, das in Paperless Superuser ist. Öffne **Einstellungen › Verbindungen › Home Assistant**.
2. Wähle **Integration einrichten › Im Marketplace öffnen**. [Installiere Kvit im Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=bryggers&repository=kvit-homeassistant&category=integration). Starte Home Assistant neu, falls es dich darum bittet.
3. Öffne bei Bedarf in Home Assistant **Einstellungen › Geräte & Dienste › Integration hinzufügen › Kvit**. Gib die Adresse ein, unter der Home Assistant Kvit erreicht, etwa `https://haus.example.net:3400`. Lass **Kvit-Schlüssel** leer und tippe auf **Weiter**.
4. Öffne den Link in Home Assistant. Falls er auf deinem Gerät nicht funktioniert, gib die sechsstellige Zahl in Kvit unter **Integration einrichten** ein. Tippe nur auf **Erlauben**, wenn du selbst die Einrichtung gestartet hast und die Zahlen übereinstimmen.
5. Tippe innerhalb von fünf Minuten in Home Assistant auf **Weiter**. Wartet Kvit noch auf Paperless, lass den Dialog offen und versuche es nach einer Minute erneut.

Nur gemeinsame Belege ohne Besitzer zählen mit. Persönliche und vertrauliche Belege, Titel, Absender und Kontodaten bleiben außen vor. Mit **Summen je Währung teilen** gibst du auch die bekannten offenen Beträge je Währung und die Anzahl der Rechnungen ohne Betrag frei. Das ist anfangs ausgeschaltet. Du kannst es beim Bestätigen der Zahl oder später in den Einstellungen einschalten. Bei nur einer offenen Rechnung ist die Summe ihr Einzelbetrag.

Du kannst den Schalter jederzeit ausschalten oder **Schlüssel widerrufen** wählen. Home Assistant kann frühere Werte im Verlauf und in Sicherungen behalten.

Die Sensoren zeigen, wie viele Aufgaben offen, überfällig, heute oder morgen fällig sind. Die nächsten sieben Tage umfassen heute und die sechs folgenden Kalendertage. Für heute und für überfällige Aufgaben siehst du Rechnungen und Antworten auch getrennt. Frag Assist zum Beispiel „Was ist bei Kvit offen?“ oder „Wann ist die nächste Frist in Kvit?“. Assist nennt keine Geldbeträge.

Bei einem Ausfall geht **Bestätigter Datenstand** aus. Die Zähler und der Kalender sind dann nicht verfügbar. Eine Automation sollte nur bei bestätigtem Datenstand Entwarnung geben.

Kvit erlaubt eine Freigabe pro Haushalt. Eine neue Einrichtung ersetzt sie nicht. Nach einem Widerruf kannst du bei der erneuten Anmeldung in Home Assistant das Schlüsselfeld leer lassen und eine neue Zahl bestätigen. Für ältere Versionen oder einen Ersatzschlüssel wähle nach dem Widerruf **Mit Schlüssel verbinden › Schlüssel erstellen**. Kvit zeigt den Schlüssel nur einmal. Gib ihn in Home Assistant ein, sobald es danach fragt.

## Kassenbons in den Vorrat (Styr)

Wer [Styr](https://github.com/sty-re/styr) betreibt, kann Kassenbons damit in den Vorrat räumen. Es braucht dafür eine Fassung, die
Kassenbons kennt, das prüft Kvit beim Verbinden.

Laufen Styr und Kvit als Apps auf demselben Home Assistant, finden sie
sich unter „Gefunden“. Dafür musst du keine zusätzlichen Ports freigeben.

In Docker genügt auf einem Rechner ein gemeinsamer Hostname
oder eine IP mit den Standardports (Styr 3000, Pleje 3100, Vink 3300, Kvit 3400).
Auch getrennte Namen wie `kvit.example.net` und `styr.example.net` gehen.
Beide Adressen müssen aus den Containern erreichbar sein. Dann finden sich die beiden selbst:

1. In Kvit in die Einstellungen, dort steht Styr unter „Gefunden“. „Verbinden“ antippen, Kvit zeigt eine Zahl. Das kann, wer in Paperless
   Superuser ist.
2. Styr fragt nach, auch mit einer Mitteilung. Steht dort dieselbe Zahl, „Erlauben“ antippen.

Aus Styr geht es genauso (Einstellungen › Verbindungen). Die Adresse steht dabei: Verbinde und erlaube nur, was du kennst. Der Schlüssel,
den Kvit so bekommt, öffnet in Styr nur die Kassenbons.

Startet Styr noch, öffne die Einstellungen erneut, sobald es läuft. Kvit sucht dann sofort wieder. Fehlt „Gefunden“ weiter, prüfe Namen, Ports und Erreichbarkeit aus beiden Containern. Auf einem Rechner hilft ein gemeinsames Docker-Netz,
[ohne](https://github.com/bryggers/.github/blob/main/ZUSAMMEN.md#eine-app-läuft-schon) oder
[im alten Aufbau mit `kvit-ts`](../docker/beispiele/tailscale/ALTE-FASSUNG.md#mit-styr-verbinden). Dazu gehört in beiden Apps `EIGENE_ADRESSE` in der
`.env`, hier `http://kvit:3000` und in Styr `http://styr:3000`, im alten Aufbau `http://kvit-ts:3000` und `http://styr-ts:3000`: Kvit sucht dann auch
dort. Sonst geht es von Hand:

1. In Styr unter Einstellungen › Siri und Kurzbefehle einen Schlüssel anlegen, Name „Kvit“, Bereich „Haushalt (API v1)“.
2. In Kvit unter Einstellungen › Verbindungen › Styr Adresse und Schlüssel eintragen. Steht Styr schon unter „Gefunden“, führt „Andere
   Adresse …“ dorthin.

Kvit prüft neue Bons und die der letzten sieben Tage. Es liest den Text aus Paperless, rechnet Mengen und Preise
nach und vergleicht alle Zeilen mit der Endsumme. Pfand und Rabatte zählen zum Preis. Stornierte Artikel bleiben draußen.
Öffne den Bon und prüfe **Für den Vorrat**. Ordne unbekannte Artikel zu, ergänze fehlende Mengen und tippe auf **Einräumen**.
Styr merkt sich bestätigte Zuordnungen für denselben Laden und denselben Aufdruck. An Styr gehen Laden, Tag, Uhrzeit,
Artikel und Mengen. Preise und Dokumente bleiben bei Kvit.

In Docker bestimmt `BONERKENNUNG`, wie Kvit die Artikel liest.

| Wert | Wirkung |
|---|---|
| `auto` (Vorgabe) | Kvit liest zuerst den Text. Reicht er nicht aus und hast du einen Bildanbieter eingerichtet, darf Kvit ihn um Hilfe bitten. |
| `paperless` | Kvit nutzt nur den erkannten Text für die Artikel. Bei Lesefehlern berichtige den Text in Paperless und tippe in Kvit auf „Artikel lesen“. |
| `aus` | Kvit überspringt die Bonerkennung. Was in Styr eingeräumt ist, bleibt dort. |

**Bei der Bildprüfung erhält der Anbieter Bilder möglicher Kassenbons, ihre Titel und die Namen der Lebensmittel aus Styr.**
Das gilt auch für persönliche Bons und offene Bons der letzten sieben Tage. Verwechslungen und Kosten sind möglich.
Die Freigabe für Dokumenttexte regelst du unabhängig davon mit `KI_NUR_BONS`.

Ohne Bildanbieter oder mit `KI_NUR_BONS=an` prüft Kvit automatisch nur einzelne Seiten ohne Dokumenttyp oder mit
einem Belegtyp wie „Kassenbon“ oder „Quittung“. Hinweise auf eine ausstehende Zahlung schließen den Scan aus.
Öffne einen übersehenen Bon und tippe auf „Artikel lesen“. Prüfe vor einer Bildfreigabe alle Seiten.
Hat Paperless den Bon als „Rechnung“ abgelegt, ändere dort zuerst den Typ auf „Kassenbon“ und warte den Abgleich ab.

Trennen lässt es sich auf beiden Seiten. Was eingeräumt ist, bleibt in Styr. Wer bisher einen kopierten Schlüssel hat, bekommt den engeren,
wenn er trennt und neu anklopft.

## Aktualisieren

Hast du mit 0.8.3 oder früher angefangen, erneuerst du zuerst einmal die
[Compose-Datei](#die-compose-datei-erneuern). Danach jedes Mal, im Ordner mit der `docker-compose.yml`:

```sh
docker compose run --rm sicherung jetzt &&
docker compose pull && docker compose up -d
```

Scheitert die Sicherung, bleibt es bei der alten Fassung. Mit eigener Datenbank
sicherst du dort und lässt die erste Zeile weg.

Migrationen laufen beim Start. Wer bei einer bestimmten Fassung bleiben will, trägt sie in `.env`
ein, etwa `KVIT_IMAGE=ghcr.io/bryggers/kvit:0.8.3`. Zurück auf eine ältere geht es nur mit der Sicherung von
vorher: erst die alte Nummer eintragen, dann [zurückspielen](#eine-sicherung-zurückspielen). Solange die Zeile dasteht, bleibt es bei dieser Fassung, auch beim Aktualisieren. Willst du wieder die neueste, nimmst du sie vorher heraus.

Selbst gebaut geht auch: im geklonten Repo `docker build -t kvit:lokal app`, dann `KVIT_IMAGE=kvit:lokal`.

Das alte Abbild bleibt liegen, etwa 65 MB. `docker image prune -f` löscht es, zusammen mit solchen Resten
anderer Dienste auf dem Rechner. Mit einer festen Nummer in der `.env` löschst du das alte mit
`docker image rm ghcr.io/bryggers/kvit:0.8.3`.

### Die Compose-Datei erneuern

In ihr steckt die nächtliche Sicherung, und das Aktualisieren ändert sie nicht. Eigene Änderungen daran
kommen vorher in die `.env` oder in eine `docker-compose.override.yml`.

**Nur für die Standarddatei.** Läuft Kvit im [alten Aufbau mit
`kvit-ts`](../docker/beispiele/tailscale/ALTE-FASSUNG.md), bleibst du bei dessen Datei und
aktualisierst, wie es dort steht. Sonst im Ordner mit der `docker-compose.yml`:

```sh
{ test -e docker-compose.yml.vorher || cp docker-compose.yml docker-compose.yml.vorher; } &&
mkdir -p sicherungen && touch .env &&
curl -fsSLO https://raw.githubusercontent.com/bryggers/kvit/main/docker/docker-compose.yml &&
docker compose up -d
sudo chown -R "$USER" sicherungen && chmod -R u+w sicherungen
```

Die alte Datei liegt danach als `docker-compose.yml.vorher` daneben. Fehlt dir etwas
Eigenes, steht es dort.

## Sicherung

Hast du mit 0.8.3 oder früher angefangen, gilt dieser Abschnitt erst, wenn du die
[Compose-Datei erneuert](#die-compose-datei-erneuern) hast.

Mit der Standarddatei läuft ein dritter Dienst. Er sichert jede Nacht nach 3 Uhr
die mitgelieferte Datenbank und das Volume `geheim` in den Ordner `sicherungen`.
War der Rechner da aus, holt er es kurz nach dem Einschalten nach. Er prüft jede
Sicherung und löscht danach, was 30 Tage alt ist. Die sieben jüngsten bleiben immer.
Von Hand, etwa vor einem Update, geht es mit
`docker compose run --rm sicherung jetzt`. Die Meldungen stehen in
`docker compose logs sicherung`. Ist die Platte voll, steht auch dort nichts.
Sieh deshalb ab und zu mit `ls sicherungen` nach, ob es einen Stand von heute gibt.

Ein anderer, eigener Ordner, etwa auf einer zweiten Platte, steht in der `.env`: `SICHERUNGEN=/mnt/platte/kvit`. Leg ihn vorher
selbst an, sonst gehört er root. Er ist dann überall gemeint, wo hier `sicherungen` steht. Die Platte muss eingehängt
sein, bevor Docker startet, sonst landet alles ohne Meldung auf der Systemplatte. `findmnt -T /mnt/platte/kvit` zeigt,
wo es wirklich liegt. Auf einer Freigabe mit Samba geht es genauso, mit NFS nur, wenn root dort schreiben darf
(`no_root_squash`). Probier es gleich mit `docker compose run --rm sicherung jetzt`.

Fällt mitten im Sichern der Strom aus, bleibt ein Ordner `.teil-…` liegen, den nur
`ls -A sicherungen` zeigt. Läuft gerade keine Sicherung, löscht ihn
`rm -rf sicherungen/.teil-*`.

Kopiere `sicherungen/`, deine `.env` und die Compose-Dateien, auch eine
`docker-compose.override.yml`, regelmäßig verschlüsselt auf einen anderen
Rechner. Auf eine zweite Platte geht es im Ordner der App mit
`cp -rf sicherungen .env docker-compose*.yml /mnt/kopie/kvit/`, auch jedes weitere Mal. Den
Zielordner legst du vorher an.

Die Dateien enthalten Schlüssel. Lesen darf sie nur, wem der Ordner
`sicherungen` gehört. Hat Docker ihn angelegt, ist das root. Dann führst du hier
einmal `sudo chown -R "$USER" sicherungen` aus, das gilt auch für die nächsten.
Auf FAT, exFAT, NTFS und Netzfreigaben hilft das nicht: Dort liest sie, wer die Platte
oder Freigabe öffnen darf.
Für eine externe Datenbank brauchst du eine eigene Sicherung.

### Eine Sicherung zurückspielen

`ls sicherungen` zeigt, was es gibt. Hinter `zurueck` kommt, was hinter `kvit-`
steht. Die zweite Sicherung eines Tages, etwa die vor einem Update, trägt auch die
Uhrzeit. Auf **demselben Rechner**:

```sh
docker compose run --rm sicherung zurueck 2026-12-28-0915 ersetzen &&
docker compose up -d --force-recreate
```

Mit `ersetzen` sichert der erste Befehl zuerst, was jetzt da steht. Der alte Stand
kommt erst an dessen Stelle, wenn er ganz eingespielt ist. Was jemand in diesen Sekunden
einträgt, geht verloren. Es braucht Platz für eine weitere Sicherung und für die
Datenbank ein zweites Mal. Fällt dabei der Strom aus, führst du beide Befehle noch
einmal aus.

Passt alles, sicherst du gleich noch einmal mit `docker compose run --rm sicherung jetzt`.
Sonst ist der jüngste Stand bis zur Nacht der, den du gerade verworfen hast.

**Startet die Datenbank nicht mehr, oder scheitert schon das Sichern,** gib ihr nach einem
Stromausfall zuerst ein paar Minuten, und sieh mit `df -h` nach, ob die Platte voll ist.
Dann machst du Platz, etwa mit `docker image prune -f`, und versuchst es noch einmal.
Hilft beides nicht, prüfst du die Sicherung, die du haben willst:

```sh
(cd sicherungen/kvit-2026-12-28-0915 && sha256sum -c SHA256SUMS)
```

Steht hinter jeder Datei `OK`, löschst du die Datenbank mit `docker compose down -v` und
führst die beiden Befehle noch einmal aus. Alles, was seit dieser Sicherung dazukam, ist
dann weg. Der Ordner `sicherungen` bleibt liegen.

### Eine Sicherung prüfen

Ohne `ersetzen` liest `docker compose run --rm sicherung zurueck 2026-12-28-0915` den ganzen Stand und meldet, ob er in
Ordnung oder beschädigt ist. Solange hier Daten stehen, ändert der Befehl nichts.

**Probier sie nicht in einem zweiten Ordner auf demselben Rechner aus.** Der Name `kvit` steht fest in der
Compose-Datei, deshalb gehört auch der zweite Ordner zu deinem laufenden Kvit: `docker compose up -d` übernimmt dort die
echte Datenbank, `docker compose down -v` löscht sie. Ein zweites, eigenes Kvit braucht vor dem ersten Start in seiner
`.env` `COMPOSE_PROJECT_NAME=kvit-zwei`, einen anderen Port, etwa `KVIT_PORT=3499`, und das passende `ORIGIN`. Steht
dort `SICHERUNGEN`, nimmt es einen anderen Ordner, sonst sichert nachts nur eins von beiden. Steht in einer mitkopierten
`docker-compose.override.yml` das Netz `bryggers`, nimmst du es dort heraus. Sonst heißen für die anderen Apps beide
`kvit`.

### Auf einen neuen Rechner umziehen

Läuft der alte noch, führst du dort zuerst
`docker compose run --rm sicherung jetzt && docker compose down` aus. Sonst fehlt, was seit
der Nacht dazukam, und beide schicken Mitteilungen.

Dann kopierst du die Dateien vor dem ersten Start auf den neuen. Steht in der
`docker-compose.override.yml` ein gemeinsames Netz, legst du es zuerst an, etwa mit
`docker network create bryggers`. Heißt der Rechner jetzt anders, änderst du `ORIGIN` in
der `.env`, ebenso einen Pfad in `SICHERUNGEN`.
Erreicht Kvit Paperless von dort nicht mehr unter der alten Adresse, etwa
`http://host.docker.internal:8000`, trägst du auch `PAPERLESS_URL` und `PAPERLESS_TOKEN` ein.
Sonst steht bei der Anmeldung nur „Paperless antwortet gerade nicht“. Dann spielst du den jüngsten Stand ein:

```sh
docker compose run --rm sicherung zurueck 2026-12-28-0915 &&
docker compose up -d --force-recreate
```

**Hast du nur den Ordner `sicherungen`,** folgst du der
[Einrichtung](#einrichten) bis vor `docker compose up -d` und legst ihn dann in
den Ordner der App. Was sonst in der `.env` stand, trägst du neu ein.
Dann kommen die beiden Befehle darüber.

Die Geräte behalten ihre Mitteilungen, die Schlüssel dafür stecken in der Sicherung.
Bei einer neuen Adresse legst du Kvit auf jedem Telefon neu auf den Home-Bildschirm und
schaltest die Mitteilungen dort wieder ein.

## Alternative mit eigener Sicherung

[backup_run.sh](../docker/sicherung/backup_run.sh) legt einen Dump der Datenbank, die Geheimnisse und
`.env` ab, 30 Tage lang. Einmal neben die Compose-Datei legen, hier unter `/opt/kvit`, dann per Cron:

```
10 3 * * * root KVIT_DIR=/opt/kvit KVIT_BACKUP_ZIEL=/backup/kvit bash /opt/kvit/backup_run.sh
```

Die Dokumente selbst liegen in Paperless. In Kvit steht, was gelesen, abgehakt und überwiesen ist, und
das bleibt, bis jemand das Dokument in Paperless löscht: nicht einmal 1 KB je Dokument, 3 MB für 3.000.
Zurückspielen auf einem leeren Rechner, im Ordner mit der Compose-Datei und mit der gesicherten `.env`:

```sh
docker compose run --rm -T --no-deps --user root --entrypoint tar kvit xzf - -C / < geheim-….tar.gz &&
docker compose up -d --wait db &&
gunzip -c kvit-db-….sql.gz | docker compose exec -T db psql -q -U kvit -d kvit &&
docker compose up -d
```

Im alten Aufbau mit `kvit-ts` heißen Dienste und Ordner anders, dort steht es
[eigens](../docker/beispiele/tailscale/ALTE-FASSUNG.md#sicherung).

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
die KI nicht mehr gilt oder das Guthaben leer ist. `/gesundheit` antwortet mit `ok`, solange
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
