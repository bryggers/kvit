<p align="center">
  <img src="docs/bilder/symbol-rund.svg" width="88" alt="Kvit-Symbol">
</p>

<h1 align="center">Kvit</h1>

*Kvit* ist Dänisch und heißt quitt. Die App meldet jedes neue Dokument aus [Paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) aufs Handy und merkt sich, was noch zu überweisen oder zu beantworten ist.
Selbst überweist sie nichts, und Zugang zu einem Konto hat sie auch nicht.

Bei uns läuft sie seit Dezember 2026. Ein fertiges Produkt ist sie nicht, und die Oberfläche gibt es nur auf Deutsch.

<table align="center">
  <tr>
    <td align="center" width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/neu-dunkel.png">
        <img src="docs/bilder/neu-hell.png" width="150" alt="Neu: Dokumente von heute und gestern, bei dreien ist etwas zu tun">
      </picture><br><sub><b>Neu</b></sub>
    </td>
    <td align="center" width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/offen-dunkel.png">
        <img src="docs/bilder/offen-hell.png" width="150" alt="Offen nach Frist, an einer Rechnung ist Ben gerade dran">
      </picture><br><sub><b>Offen</b></sub>
    </td>
    <td align="center" width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/beleg-dunkel.png">
        <img src="docs/bilder/beleg-hell.png" width="150" alt="Ein Beleg: Ausschnitt mit gelb markierten Stellen, darunter IBAN, Betrag und Zweck zum Kopieren">
      </picture><br><sub><b>Beleg</b></sub>
    </td>
    <td align="center" width="25%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/ausgaben-dunkel.png">
        <img src="docs/bilder/ausgaben-hell.png" width="150" alt="Ausgaben eines Jahres je Monat, darunter, was regelmäßig abgeht und seit wann es teurer ist">
      </picture><br><sub><b>Ausgaben</b></sub>
    </td>
  </tr>
</table>

## Der Schornsteinfeger war da

1. Seine Rechnung kommt per Mail, und Paperless legt sie ab. Kurz darauf steht bei Anna und Ben auf dem Handy „Schornsteinfeger Voß: 68,40 €“, darunter „Kehrung. Bitte bis 18. Dezember überweisen.“
2. Ein Tipp zeigt die Stellen auf der Rechnung, gelb markiert. Darunter stehen IBAN, Betrag und Zweck zum Kopieren. Wer lieber scannt, nimmt den GiroCode.
3. Sobald Anna die IBAN kopiert, steht bei Ben unter **Offen** „Anna ist gerade dran“.
4. Danach tippt sie auf „Überwiesen“, und auf Bens Handy steht „Anna hat überwiesen“.

## Nach dem Einkauf

<picture>
  <source media="(max-width: 1011px) and (prefers-color-scheme: dark)" srcset="docs/bilder/bon-schmal-dunkel.png" width="620">
  <source media="(max-width: 1011px)" srcset="docs/bilder/bon-schmal-hell.png" width="620">
  <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/bon-dunkel.png">
  <img src="docs/bilder/bon-hell.png" width="250" align="right" alt="Ein Kassenbon in Kvit: Milch, Spaghetti, Tomaten, Eier und Hackfleisch mit Menge, bei den Möhren die Frage „Wie viel?“, darüber der Knopf „Einräumen“">
</picture>

Läuft daneben [Styr](https://github.com/sty-re/styr), die App für Einkaufsliste und Vorrat, räumt Kvit dort ein, was auf dem Kassenbon steht.

1. Anna scannt den Bon wie jeden anderen Beleg. Ein paar Minuten später steht auf dem Handy „NordKauf: 30,59&nbsp;€“, darunter „Einkauf. 5 Sachen zum Einräumen.“
2. Ein Tipp zeigt, was Kvit gelesen hat: „Spaghetti, 1000&nbsp;g“, klein darunter „2&nbsp;×&nbsp;NK SPAGHETTI 500G“, wie es gedruckt ist. Was nicht stimmt, tippt man an.
3. Bei den Möhren fragt es „Wie viel?“, denn auf dem Bon stehen Kilo, und im Vorrat zählt man sie in Stück.
4. Noch ein Tipp auf „Einräumen“, und der Einkauf steht in Styr im Vorrat. Von der Einkaufsliste ist er auch weg.

Beim nächsten Bon aus dem Laden weiß Styr das alles noch. Wer mag, lässt Kvit Bekanntes dann gleich selbst einräumen. Blumen und Brötchen bleiben draußen: In den Vorrat kommt nur, was er schon führt oder was man selbst dazunimmt. Preise bekommt Styr nicht.<br clear="right">

## Ist darauf noch Garantie?

<picture>
  <source media="(max-width: 1011px) and (prefers-color-scheme: dark)" srcset="docs/bilder/suche-schmal-dunkel.png" width="620">
  <source media="(max-width: 1011px)" srcset="docs/bilder/suche-schmal-hell.png" width="620">
  <source media="(prefers-color-scheme: dark)" srcset="docs/bilder/suche-dunkel.png">
  <img src="docs/bilder/suche-hell.png" width="250" align="right" alt="Die Suche nach „garantie“ findet drei Rechnungen und zeigt bei jeder die Stelle, an der es steht">
</picture>

1. Der Geschirrspüler streikt. Wann der gekauft wurde, weiß keiner mehr.
2. Ben tippt „garantie“ in die Suche. Kvit findet das Wort auf drei Rechnungen und zeigt gleich, was dort steht: „Garantie 5 Jahre ab Kaufdatum“, vom 18. März 2024.
3. Ein Tipp öffnet die Rechnung, die Stelle ist gelb. „Teilen“ schickt sie an den Kundendienst.

Wortteile genügen, auch mehrere: „versich“, „38,20“ oder „becker 2024“. Gesucht wird in Absender, Titel, Betrag und Datum und im ganzen Text. Wer lieber blättert, grenzt die **Ablage** nach Absender, Art, Jahr und Thema ein. Dort liegt alles, was in Paperless ist, auch von vor Kvit.<br clear="right">

## Und sonst

- Die erste Person bekommt jedes Dokument gemeldet, auch Abgebuchtes und Bezahltes. Alle weiteren nur, wenn etwas zu überweisen oder zu beantworten ist. Umstellen kann das jede Person selbst.
- Briefe mit Frist stehen genauso unter **Offen**, etwa die Anmeldung für den Ganztag.
- Kvit erinnert drei Tage vor der Frist (über Feiertage früher, damit die Überweisung noch ankommt), am Tag davor und wenn sie vorbei ist. Ohne Frist meldet es sich nach zehn Tagen noch einmal.
- Kommt dieselbe Rechnung per Mail und mit der Post, steht sie nur einmal unter **Offen**. Eine Mahnung ordnet Kvit der Rechnung zu, solange keine Gebühr dazukommt.
- Hat ein Absender eine andere IBAN als früher, sagt Kvit das dazu.
- Ist unklar, ob oder wie viel zu zahlen ist, heißt es „Bitte ansehen“. Unter **Offen** stellt man so einen Beleg selbst.
- Unter **Ausgaben** steht, was auf den Rechnungen und Belegen eines Jahres zusammenkommt, was regelmäßig abgeht und seit wann es teurer ist. Der Beleg von PayPal und die Rechnung des Ladens zählen zusammen einmal. Ein Haushaltsbuch ist das nicht, es zählt nur, was in Paperless liegt.
- Titel, Absender, Art, Datum, Betrag, Frist und Themen kann man antippen und berichtigen. Kvit ändert sie auch in Paperless.
- Papier lässt sich gleich mit dem Handy fotografieren, Blatt für Blatt, und PDFs lassen sich hineinziehen. Eingelesen wird es in Paperless.
- Wer zwanzig Briefe auf einmal scannt, bekommt eine einzige Mitteilung.
- Gehört ein Dokument in Paperless einer Person, sieht es auch in Kvit nur sie. Lohnabrechnungen stehen nie mit Betrag da.
- Auf breiten Schirmen, etwa am Mac, stehen Liste, Original und Überweisung nebeneinander.

## Was man braucht

| Nötig | Wofür |
|---|---|
| [Paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) ab 3.1 | dort liegen die Dokumente. Für „Nur lesen“ genügt [ein eigenes Konto mit Leserechten und Freigaben](docs/betrieb.md#einrichten) |
| [Home Assistant OS](https://github.com/bryggers/kvit-homeassistant) oder Docker | Datenbank und Schlüssel bringt Kvit selbst mit |
| HTTPS, etwa über Caddy, Traefik oder [Tailscale](docker/beispiele/tailscale/LIESMICH.md) | ohne gibt es keine Mitteilungen, das verlangen die Browser |

| Freiwillig | Dann |
|---|---|
| [Claude, OpenAI oder ein eigener KI-Server](docs/betrieb.md#lesen-mit-und-ohne-ki) | liest Kvit freie Texte, etwa Fristen in Briefen. Zahlungsdaten aus XRechnungen, ZUGFeRD und GiroCodes in PDFs erkennt Kvit auch ohne KI |
| [Styr](https://github.com/sty-re/styr), neuer als 0.2.0 | liest Kvit Artikel aus dem Text von Paperless und räumt sie mit dir in den Vorrat. [So verbindest du beide](docs/betrieb.md#kassenbons-in-den-vorrat-styr) |
| [Integration für Home Assistant](docs/betrieb.md#home-assistant) | erscheinen offene Rechnungen, Antworten und Fristen gemeinsamer Belege als Sensoren und Kalender. Summen gibst du bei Bedarf frei |
| Anmeldedienst mit OpenID Connect, etwa Authentik, Keycloak oder Pocket ID | meldet man sich darüber an, sonst mit dem Konto aus Paperless |

Für Kassenbons genügt die Texterkennung von Paperless. In der [App für Home Assistant](https://github.com/bryggers/kvit-homeassistant/blob/main/kvit/DOCS.md#kassenbons-automatisch-erkennen) ist **Paperless** voreingestellt. Wenn du einen Bildanbieter wählst, bekommt er nur bei unklarem Text das Bild eines möglichen Bons, den Titel und die Lebensmittelnamen aus Styr. Das betrifft auch persönliche Bons und die letzten sieben Tage. Kvit kann einen Beleg verwechseln.

In Docker kannst du mit `BONERKENNUNG=paperless` Bonbilder ausschließen. Eine KI für Dokumente erhält unabhängig davon Text, Titel, Absender, Art und Datum. Lohnabrechnungen bleiben im Haus, weitere Typen nennt man in `KI_OHNE`. Fehlt der Typ in Paperless, geht auch eine Lohnabrechnung hinaus. Setze `KI_NUR_BONS=an`, wenn Kvit Dokumenttexte nur lokal lesen soll.

Mit Schreibzugriff füllt Kvit in Paperless die Felder Betrag, Fällig am und Erledigt am, wenn nötig legt es sie an. Das Eingangs-Tag nimmt es weg, sobald alle abgehakt haben, die jedes Dokument gemeldet bekommen. Nach neunzig Tagen geschieht das von selbst, außer Kvit konnte es nicht lesen. Sonst ändert es dort nur, was man selbst berichtigt, hinzufügt oder wegwirft. Weggeworfenes liegt dort im Papierkorb.

Eigene Dokumenttypen und Felder sind kein Problem: Kvit nimmt, was es in Paperless vorfindet, auch auf Englisch.

## Installieren

### Home Assistant OS

[![Kvit in Home Assistant öffnen](https://my.home-assistant.io/badges/supervisor_addon.svg)](https://my.home-assistant.io/redirect/supervisor_addon/?addon=8a37b347_kvit&repository_url=https%3A%2F%2Fgithub.com%2Fbryggers%2Fkvit-homeassistant)

Füge die Quelle hinzu und installiere Kvit. Starte die App und tippe auf **Benutzeroberfläche öffnen**.
Kvit erkennt die Paperless-App auf demselben Gerät. Nach deiner Zustimmung richtet es ein eigenes Lesekonto ein.
[So verbindest du Paperless und sicherst deine Daten](https://github.com/bryggers/kvit-homeassistant/blob/main/kvit/DOCS.md).

### Docker

Du brauchst Docker ab 24 mit Compose ab 2.20 auf amd64 oder arm64.
Ersetze vor dem Kopieren `192.168.1.20` durch die Adresse des Rechners, auf dem Docker läuft.
Sind fremde Geräte im Netz, richte vor der Anmeldung [HTTPS](docs/betrieb.md#https) ein.

```sh
mkdir -p kvit/sicherungen && cd kvit
curl -LO https://raw.githubusercontent.com/bryggers/kvit/main/docker/docker-compose.yml
curl -L -o .env https://raw.githubusercontent.com/bryggers/kvit/main/app/.env.example && chmod 600 .env
sed -i 's|^ORIGIN=.*|ORIGIN=http://192.168.1.20:3400|' .env   # Adresse dieses Rechners
docker compose up -d --wait
docker compose exec kvit cat /tmp/kvit-einrichten
```

Öffne den einmaligen Link nur selbst. Hast du `PAPERLESS_URL` und `PAPERLESS_TOKEN` schon gesetzt, entfällt der letzte Befehl und du kommst direkt zur Anmeldung.

1. Nimm die Adresse, unter der du Paperless von einem anderen Gerät erreichst. In Docker meint `localhost` den Kvit-Container. [So findest du die Adresse und den API-Token für Kvit](docs/betrieb.md#einrichten).
2. Lass **Nur lesen** an und tippe auf **Verbindung prüfen**.
3. Melde dich mit deinem persönlichen Paperless-Konto an. Öffne unter **Ablage** einen bekannten Beleg. Du siehst deine eigenen Dokumente und die ohne Besitzer. **Neu** kann anfangs leer sein.

Für Sensoren und den Fristenkalender [installiere die Integration im Home-Assistant-Marketplace](https://my.home-assistant.io/redirect/marketplace_repository/?owner=bryggers&repository=kvit-homeassistant&category=integration). [So verbindest du Kvit per Bestätigung](docs/betrieb.md#home-assistant).

Was schon in Paperless liegt, meldet Kvit nicht nach. Nur was dort noch das Eingangs-Tag hat, liest es gleich nach dem Verbinden und stellt es still unter **Neu**. Trägt dort fast alles noch das Tag, [nimm es vorher weg](docs/betrieb.md#einrichten). Wenn du den Token in der Umgebung setzt, schaltest du „Nur lesen“ mit `PAPERLESS_NUR_LESEN=an` ein.

Für Mitteilungen muss Kvit auf dem iPhone auf dem Home-Bildschirm liegen, das will Apple so. Ins offene Internet gehört es nicht.

## Anleitungen

- [Einrichten, Anmeldung, Sicherung und Überwachung](docs/betrieb.md)
- [Alle Einstellungen](app/.env.example)
- [Aufbau](docs/architektur.md) und [Oberfläche](docs/oberflaeche.md)

## Entwickeln

Gebaut mit SvelteKit und PostgreSQL. Zum Entwickeln werden Datenbank, Paperless, Styr, Claude-API und Anmeldung nachgespielt. Wie das geht, steht in [CLAUDE.md](CLAUDE.md#entwickeln).

## Lizenz

[AGPL-3.0-or-later](LICENSE), dazu die [Lizenzen der Abhängigkeiten](docs/lizenzen.md).
