# Tailscale mit `kvit-ts`, der alte Aufbau

Für Installationen nach der früheren Fassung dieses Beispiels: mit der
`docker-compose.yml` aus diesem Ordner und den Containern `kvit-ts`, `kvit` und
`kvit-db`. Neu richtest du Kvit [anders](LIESMICH.md) ein.

## Wenn Kvit nicht mehr antwortet

Kvit hängt hier am Netz des Tailscale-Containers. Startet der allein neu, bleibt
Kvit im alten Netz zurück. Nach einem Stromausfall startet Docker bis Fassung 28
Kvit manchmal gar nicht erst. Beides behebt im Ordner mit der `docker-compose.yml`:

```sh
docker compose up -d && docker compose restart kvit
```

[sidecar_waechter.sh](sidecar_waechter.sh) macht das per Cron alle fünf Minuten von
selbst, nach 0.8.4 auch nach einem Stromausfall. Läuft er bei dir schon, ersetz ihn
durch die neue Fassung.

```
*/5 * * * * root /pfad/zu/sidecar_waechter.sh
```

## Umsteigen

Im [neuen Aufbau](LIESMICH.md) kommt Kvit nach jedem Neustart von selbst wieder, und es
sichert sich nachts selbst. Adresse, Konten, Anmeldungen und Einträge bleiben. Rechne
mit ein paar Minuten, in denen Kvit aus ist.

Zuerst im alten Ordner, während Kvit noch läuft. `neu` ist der neue Ordner, den es noch
nicht gibt:

```bash
umask 077
alt=$PWD neu=~/bryggers/kvit
stand=$neu/sicherungen/kvit-$(date +%F)
mkdir -p "$stand/geheim"
docker compose exec -T kvit-db pg_dump -U kvit -Fc kvit > "$stand/daten.dump" &&
sudo cat geheim/db_passwort > "$stand/geheim/db_passwort" &&
sudo cat geheim/vapid.json > "$stand/geheim/vapid.json" &&
(cd "$stand" && sha256sum daten.dump geheim/* > SHA256SUMS) &&
grep -v -E '^(TS_|EIGENE_ADRESSE=)' .env > "$neu/.env" &&
docker compose down && cd "$neu" && ls "$stand"
```

Stehen am Ende `SHA256SUMS`, `daten.dump` und `geheim` da, führst du in derselben Bash den
ersten Block aus der [neuen Anleitung](LIESMICH.md#einrichten) aus. Statt den Container
neu anzumelden, übernimmst du das Gerät und spielst dann den Stand ein:

```bash
docker compose run --rm --entrypoint sh -v "$alt/ts-state:/alt:ro" tailscale -c 'cp -a /alt/. $TS_STATE_DIR/' &&
docker compose run --rm sicherung zurueck "$(basename "$stand")" &&
docker compose up -d
```

Heißt das Gerät bei dir nicht `kvit`, trag den Namen vorher in `tailscale.yml` bei
`TS_HOSTNAME` und in der `.env` bei `ORIGIN` ein. Hattest du die `docker-compose.yml` oder
die `docker-compose.override.yml` geändert, etwa für ein weiteres Docker-Netz, übernimm
das in die neue `docker-compose.override.yml`. Es gehört jetzt an `kvit`, nicht an
`kvit-ts`. Mit Styr bleibt Kvit verbunden. Zieht auch Styr um, trenne in Kvit die
Verbindung und verbinde beide neu.

Läuft alles, nimmst du die alten Einträge aus dem Cron und löschst irgendwann den alten
Ordner. Bis dahin kommst du zurück, indem du im neuen Ordner `docker compose down` und
im alten `docker compose up -d` ausführst.

## Paperless erreichen

Läuft Paperless im selben Tailnet, genügt seine Adresse dort, sofern der Host
Namen aus dem Tailnet auflöst. Läuft es auf demselben Host in einem eigenen
Compose-Projekt, geht es ohne Umweg über Tailscale: sein Netz an `kvit-ts`
hängen (nicht an `kvit`, das kein eigenes Netz hat). In
[docker-compose.yml](docker-compose.yml) steht das auskommentiert.
`PAPERLESS_URL` ist dann der Name seines Containers, etwa
`http://paperless-webserver-1:8000`, und `PAPERLESS_LINK` die Adresse, unter der
man es im Browser öffnet.

## Mit Styr verbinden

Der Sidecar holt nur Anfragen herein. Nach draußen geht Kvit über das
Docker-Netz und den DNS des Rechners und kennt die Namen aus dem Tailnet
deshalb meist nicht. Läuft Styr nach demselben Beispiel auf diesem
Rechner, hilft ein gemeinsames Docker-Netz. Lege neben `docker-compose.yml`
eine `docker-compose.override.yml` an.

```yaml
services:
  kvit-ts:
    networks: [default, bryggers]
networks:
  bryggers:
    external: true
```

In `.env` kommt der Name des Sidecars in diesem Netz dazu:

```env
EIGENE_ADRESSE=http://kvit-ts:3000
```

Dann das Netz anlegen und neu starten:

```sh
docker network inspect bryggers >/dev/null 2>&1 || docker network create bryggers
docker compose up -d
```

Mach dasselbe im Ordner von Styr mit `styr-ts`. In Kvit steht Styr danach unter
**Gefunden** mit `styr-ts:3000`.

Compose legt den Sidecar dabei neu an. Ist Kvit danach nicht erreichbar, hilft ein
Neustart, siehe [oben](#wenn-kvit-nicht-mehr-antwortet).

## Aktualisieren

```sh
sudo KVIT_DIR="$PWD" bash ../../sicherung/backup_run.sh &&
docker compose pull kvit && docker compose up -d --no-deps kvit
```

Die erste Zeile [sichert](#sicherung) vorher. Liegt das Skript woanders, passt du den Pfad an.

`--no-deps` lässt den Sidecar in Ruhe. Migrationen laufen beim Start von Kvit.

## Sicherung

Wie bei jeder Installation mit [docker/sicherung/](../../sicherung/), siehe
[docs/betrieb.md](../../../docs/betrieb.md#sicherung):

```
10 3 * * * root KVIT_DIR=/pfad/zu/docker/beispiele/tailscale bash /pfad/zu/docker/sicherung/backup_run.sh
```

Zurückspielen in einem leeren Ordner, neben den Compose-Dateien, `serve.json` und der gesicherten `.env`. Läuft Kvit auf
diesem Rechner noch, hältst du es vorher in seinem Ordner mit `docker compose down` an. Zum Ausprobieren taugt das
nicht: Der neue Ordner nimmt ihm die Container weg, und was jemand einträgt, landet dort. Kopier auch `ts-state` mit,
dann bleibt es derselbe Knoten. Gibt es den Ordner nicht mehr, löschst du den alten Knoten in der Admin-Konsole, sonst
heißt der neue `kvit-1`, und öffnest nach dem letzten Befehl den Link aus `docker compose logs kvit-ts`. `geheim` ist
hier ein Ordner, und die Datenbank heißt `kvit-db`. Steht in der `docker-compose.override.yml` das Netz `bryggers`,
legst du es vorher mit `docker network create bryggers` an:

```sh
S=20261230-031000   # die Zeit aus dem Dateinamen
sudo sh -c "cp /pfad/zum/alten/ordner/backup/*$S* ." && sudo chown "$USER" *$S* &&
mv env-$S.bak .env && mv docker-compose-$S.yml.bak docker-compose.yml
test ! -e docker-compose-$S.override.yml.bak || mv docker-compose-$S.override.yml.bak docker-compose.override.yml
gzip -t geheim-$S.tar.gz kvit-db-$S.sql.gz &&
sudo tar xzf geheim-$S.tar.gz &&
docker compose up -d --wait kvit-db &&
gunzip -c kvit-db-$S.sql.gz | docker compose exec -T kvit-db psql -q -o /dev/null -v ON_ERROR_STOP=1 -U kvit -d kvit &&
docker compose up -d
```

### Zurück auf die vorige Fassung

Das geht im selben Ordner mit der Sicherung von vorher. Trag die alte Nummer in `.env` ein,
etwa `KVIT_IMAGE=ghcr.io/bryggers/kvit:…`, dann:

```sh
S=20261230-031000   # die Zeit aus dem Dateinamen
sudo gzip -t backup/kvit-db-$S.sql.gz &&
docker compose down && sudo mv postgres postgres.vorher &&
docker compose up -d --wait kvit-db &&
sudo gunzip -c backup/kvit-db-$S.sql.gz | docker compose exec -T kvit-db psql -q -o /dev/null -v ON_ERROR_STOP=1 -U kvit -d kvit &&
docker compose up -d
```
