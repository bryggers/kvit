#!/usr/bin/env bash
# Nur auf einem frischen GitHub-Runner. Das Archiv und alle Konten entstehen hier.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
umask 077
hier=$PWD
cd "$(mktemp -d)"
export COMPOSE_PROJECT_NAME="kvit-probe-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
cp "$hier/docker/docker-compose.yml" .
kvit=http://127.0.0.1:3400
papier=http://127.0.0.1:8000
printf 'KVIT_IMAGE=kvit:probe\nKVIT_PORT=127.0.0.1:3400\nORIGIN=%s\nKI_ANBIETER=aus\n' "$kvit" > .env
export PAPERLESS_SECRET_KEY PAPERLESS_ADMIN_PASSWORD
PAPERLESS_SECRET_KEY=$(openssl rand -hex 64)
PAPERLESS_ADMIN_PASSWORD=$(openssl rand -hex 24)
passwort=$(openssl rand -hex 24)
cat > docker-compose.override.yml <<'YML'
services:
  broker:
    image: valkey/valkey:9-alpine
  papier:
    image: ghcr.io/paperless-ngx/paperless-ngx:3.6.3@sha256:51992fd0d2b070a52c55b389025ee13d80991f05828f3c07b360e15d6a58b517
    depends_on: [broker]
    ports: ['127.0.0.1:8000:8000']
    environment:
      PAPERLESS_SECRET_KEY: ${PAPERLESS_SECRET_KEY:?}
      PAPERLESS_ADMIN_USER: dienst
      PAPERLESS_ADMIN_PASSWORD: ${PAPERLESS_ADMIN_PASSWORD:?}
      PAPERLESS_REDIS: redis://broker:6379
      PAPERLESS_DBENGINE: sqlite
      PAPERLESS_TASK_WORKERS: 1
      PAPERLESS_THREADS_PER_WORKER: 1
YML
trap 'docker compose down -v --remove-orphans' EXIT
trap 'echo "Fehler in der Paperless-Probe, Zeile $LINENO" >&2' ERR
docker compose up -d papier
docker build -t kvit:probe "$hier/app"
docker compose up -d --wait --wait-timeout 300 papier kvit

echo 'Zwei getrennte Konten in Paperless einrichten.'
api() { curl --fail --silent --show-error --max-time 30 -H 'Accept: application/json; version=10' "$@"; }
token=$(api --data-urlencode "password=$PAPERLESS_ADMIN_PASSWORD" --data username=dienst "$papier/api/token/" | jq -er '.token')
archiv() { api -H "Authorization: Token $token" "$@"; }
archiv "$papier/api/ui_settings/" | jq -e '.user.username == "dienst" and (.settings.version | contains("3.6.3"))' >/dev/null
anna=$(jq -n --arg p "$passwort" '{username:"anna",password:$p,user_permissions:["view_document","add_document","view_uisettings"]}' |
  archiv -H 'Content-Type: application/json' --data-binary @- "$papier/api/users/" | jq -er '.id')

echo 'Eine künstliche Rechnung über die Paperless-API einliefern.'
printf 'Musterwerkstatt\nRechnung\nReparatur eines Fahrrads.\n' > rechnung.txt
api -u "anna:$passwort" -F 'document=@rechnung.txt;type=text/plain' -F 'title=Fahrradwerkstatt' "$papier/api/documents/post_document/" > /dev/null
for versuch in {1..90}; do
  archiv "$papier/api/documents/" > bestand.json
  if jq -e '.count == 1' bestand.json >/dev/null; then break; fi
  sleep 2
done
id=$(jq -er --argjson anna "$anna" '.results[] | select(.owner == $anna and .title == "Fahrradwerkstatt") | .id' bestand.json)
echo 'Rechnung verarbeitet und dem persönlichen Konto zugeordnet.'

link=$(docker compose exec -T kvit cat /tmp/kvit-einrichten)
test "${link%#*}" = "$kvit/einrichten"
formular() { curl -sS --max-time 45 -H "Origin: $kvit" -H 'Accept: text/html' "$@"; }
ziel=$(formular -o /dev/null -w '%{http_code} %{redirect_url}' --data-urlencode "code=${link#*#}" \
  --data-urlencode "token=$token" --data 'adresse=http://papier:8000&lesen=an' "$kvit/einrichten")
unset link
test "$ziel" = "303 $kvit/anmelden"
docker compose exec -T kvit test ! -e /tmp/kvit-einrichten
echo 'Kvit hat den Zugang des Dienstkontos geprüft und den Einrichtungslink entfernt.'

ziel=$(formular -c sitzung -o /dev/null -w '%{http_code} %{redirect_url}' --data-urlencode "passwort=$passwort" \
  --data 'benutzername=anna&weiter=/ablage' "$kvit/anmelden")
test "$ziel" = "303 $kvit/ablage"
formular -f -b sitzung "$kvit/ablage" > ablage.html
grep -q 'Fahrradwerkstatt' ablage.html
formular -f -b sitzung "$kvit/dokument/$id" > beleg.html
grep -q 'Fahrradwerkstatt' beleg.html
grep -q 'Nur lesen ist eingeschaltet' beleg.html
if grep -q 'Titel ändern' beleg.html; then echo 'Bearbeitung im Lesemodus sichtbar.'; exit 1; fi
echo 'Anna sieht die Rechnung in der Ablage und auf dem Beleg im Lesemodus.'

status=$(formular -b sitzung -o antwort.html -w '%{http_code}' --data 'titel=NeuerTitel' "$kvit/dokument/$id?/aendern")
test "$status" = 403
grep -q 'Das Konto von Kvit darf in Paperless nichts ändern' antwort.html
archiv "$papier/api/documents/$id/" | jq -e '.title == "Fahrradwerkstatt"' >/dev/null
echo 'Der Lesemodus verhindert die Titeländerung. Der Titel in Paperless ist unverändert.'
