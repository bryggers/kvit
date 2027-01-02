# Änderungsverlauf

## Noch nicht veröffentlicht

- ⌘F und Strg+F springen auch im Blatt „Absender“ zur Suche. Ein Rahmen zeigt, wo du tippen kannst.
- Die Suche und wartende Knöpfe sind leichter zu lesen. Im Dunkeln haben Hauptknöpfe auch beim Anmelden und im Blatt weiße Schrift auf Blauviolett.
- Bei erhöhtem Kontrast im Dunkeln kannst du die Wischknöpfe in „Neu“ und „Offen“ wieder lesen.
- Mit „Bewegung reduzieren“ bleiben die Zeichen der Leiste beim Drücken gleich groß.
- Nach Escape gilt schon der erste Tipp auf die Rückfrage.

## 0.9.3 (2027-01-02)

- Unter **Einstellungen › Konto** kannst du jetzt alle Kvit-Sitzungen deines Kontos beenden. Kvit schaltet dessen Mitteilungen aus und widerruft vorhandene OpenID-Connect-Refresh-Tokens, wenn der Anbieter das unterstützt. Die Anmeldung beim Anbieter bleibt bestehen.

## 0.9.2 (2027-01-01)

- Beim Verbinden mit Home Assistant kannst du Summen je Währung ausdrücklich freigeben. Du kannst die Auswahl später in Kvit ändern.
- Die Integration bekommt getrennte Fristen für gemeinsame Rechnungen und Antworten sowie die Uhrzeit des letzten erfolgreichen Paperless-Abgleichs. Ein Zeitstempel in der Zukunft gilt als unbestätigt.

## 0.9.1 (2027-01-01)

- Unter **Einstellungen › Verbindungen › Home Assistant › Integration einrichten** öffnest du den Marketplace und verbindest Kvit über eine sechsstellige Zahl. Du brauchst keinen Schlüssel zu kopieren.

## 0.9.0 (2027-01-01)

- Unter **Einstellungen › Verbindungen › Home Assistant** kannst du offene Rechnungen, Antworten und Fristen gemeinsamer Belege freigeben. Summen je Währung bleiben ausgeschaltet, bis du sie freigibst.

## 0.8.10 (2026-12-31)

- Startet Styr später als Kvit, öffne die Einstellungen in Kvit erneut, sobald Styr läuft. Kvit sucht sofort wieder nach Styr.
- Zum Verbinden tippst du unter **Gefunden** bei Styr auf **Verbinden**. Vergleiche die Zahl in beiden Apps und bestätige in Styr, wenn sie übereinstimmt.

## 0.8.9 (2026-12-31)

- Mit Styr liest Kvit Artikel und Mengen direkt aus dem Text von Paperless. Dafür brauchst du keinen KI-Schlüssel.
- Bei einem bezahlten Bon zeigt Kvit den geprüften Endbetrag auch ohne KI an. Fehlende Beträge ergänzt Kvit beim nächsten Abgleich. Der Vorrat bleibt dabei unverändert.
- In Docker schließt `BONERKENNUNG=paperless` Bonbilder aus. Die Voreinstellung `auto` nutzt einen eingerichteten Bildanbieter nur bei unklarem Text.

## 0.8.8 (2026-12-31)

- Mit Styr liest Kvit Artikel, Stückzahlen und Gewichte aus dem Text von Paperless. Dafür brauchst du keinen KI-Schlüssel.
- Kvit rechnet die Preise nach. Bleibt ein Bon unklar, kannst du den Text in Paperless berichtigen und auf „Artikel lesen“ tippen.
- Mit einem eingerichteten Bildanbieter prüft Kvit zuerst den Text. In Docker schließt `BONERKENNUNG=paperless` Bonbilder aus. Mit `BONERKENNUNG=aus` schaltest du die Erkennung ab.

## 0.8.7 (2026-12-31)

- Mit `KI_NUR_BONS=an` liest Kvit Artikel auf Kassenbons für Styr. Die Texte anderer Dokumente bleiben bei Kvit. E-Rechnungen und GiroCodes liest Kvit weiter lokal.
- Kvit prüft den Dokumenttyp und die Bonmerkmale, bevor es ein Bild sendet. Über „Artikel lesen“ kannst du einen übersehenen Bon bestätigen.
- In den Einstellungen siehst du, wer die Bilder liest und ob die letzte Anfrage geklappt hat.

## 0.8.6 (2026-12-31)

- Mit der [App für Home Assistant OS](https://github.com/bryggers/kvit-homeassistant) kannst du Paperless verbinden, ohne einen Token zu kopieren.
- Für „Nur lesen“ genügt ein Paperless-Konto mit Leserechten und Freigaben. Löschst du einen Beleg oder entziehst die Freigabe, verschwindet er beim nächsten Abgleich. Bei erneuter Freigabe bleiben deine Haken erhalten.
- Unter Home Assistant öffnest du das Original auch ohne eigenen Paperless-Port. Der Link bleibt bei Rechnungen mit GiroCode und beim Einräumen sichtbar.
- Beim Neustart wartet Kvit auf einen laufenden Abgleich, bevor die Datenbankverbindung schließt.
- Legst du das erste Posteingangs-Tag in Paperless an, während Kvit läuft, bleiben abgehakte Briefe auch nach dem nächsten Abgleich abgehakt.
- Was du mit „Nur lesen“ abhakst, bleibt in Paperless im Posteingang, auch wenn du Kvit später Schreibzugriff gibst.
- Fehlt bei der Anmeldung ein Leserecht, nennt Kvit die passenden Felder unter „Benutzer & Gruppen“.

## 0.8.5 (2026-12-30)

- Holst du ein Dokument in Paperless aus dem Papierkorb oder spielst eine Sicherung von Kvit zurück, bleibt erledigt, was dort unter „Erledigt am“ ein
  Datum hat. Bisher stand es wieder unter „Offen“, und wer sich darauf verließ, überwies zweimal.
- Leerst du in Paperless den Eigentümer, damit alle ein Dokument sehen, erkennt Kvit, wenn jemand dieselbe Rechnung schon hat. Bisher stand sie dort
  zweimal, und der Betrag zählte doppelt. Dasselbe passierte mit einer Mahnung, die Kvit zuerst falsch gelesen hatte.
- Konnte Kvit neue Dokumente nicht lesen, heißt es unter „Offen“ jetzt „Bitte ansehen“. Bisher stand dort „Nichts offen“ mit einem Haken.
- Kommt eine Rechnung zweimal mit verschiedenen Bankverbindungen, bleiben beide unter „Offen“ und warnen. Bisher galt die zweite als Kopie und war
  weg, auch wenn die erste die gefälschte war.
- Kennt Kvit von einem Absender schon länger eine andere IBAN, zählt „Dieselbe IBAN wie früher“ erst, wenn der Beleg mit der neuen seit 25 Tagen da
  ist. Sonst genügte einem Betrüger ein Brief vorweg. Liegt der frühere Beleg nur bei jemand anderem, steht sein Datum nicht mehr da.
- Steht die IBAN nur im GiroCode oder in der E-Rechnung und nicht im Text, sagt Kvit es dazu: Über einen Code lässt sich ein anderer kleben.
- Steht in einer Rechnung, dass du überweisen sollst oder bis wann sie zahlbar ist, und die KI hält sie trotzdem für bezahlt oder abgebucht, ohne dass
  davon etwas dasteht, heißt es „bitte ansehen“. Bisher fehlte sie unter „Offen“, vor allem mit kleinen Modellen auf dem eigenen Server.
- Eigener KI-Server:
  - Kvit bittet Modelle, die erst nachdenken, das zu lassen. Ohne Grafikkarte dauerte eine Rechnung sonst fünf Minuten, und dann gab Kvit auf.
    `qwen3-vl:8b` hört bei Ollama nicht darauf: Lade dort `qwen3-vl:8b-instruct` und trag es danach als `KI_MODELL` in die `.env` ein.
  - Liest der Server von einem langen Dokument nur das Ende, wie Ollama ab Werk, verwirft Kvit die Antwort. In den Einstellungen steht, was hilft.
    Bisher wurde aus der Rechnung ein Brief ohne Betrag. Bei zwei oder drei Seiten fällt es nicht immer auf, setze bei Ollama deshalb in jedem Fall
    `OLLAMA_CONTEXT_LENGTH=16384`.
- Lässt ein Dokument Kvit beim Lesen dreimal abstürzen, überspringt es Kvit und sagt „bitte ansehen“. Bisher startete es immer wieder neu und las gar
  nichts mehr.
- In sehr langen Dokumenten brauchte die Suche mehrere Sekunden, und so lange antwortete Kvit niemandem.
- Kennt Paperless den Namen in der Adresse nicht, nennt Kvit beim Einrichten `PAPERLESS_ALLOWED_HOSTS`. Bisher hieß es, dort antworte kein Paperless.
- Ist Kvits Konto in Paperless kein Superuser, steht das spätestens nach einer Stunde in den Einstellungen. Bisher fehlte still, was jemand selbst
  hochgeladen hatte.
- Die Suche nach den anderen Apps blieb manchmal leer, wenn eine davon fehlt und der Rechner lange nach ihrem Namen sucht. Jetzt findet sie die
  übrigen.
- In Firefox lässt sich eine Zeile jetzt mit der Maus aufziehen. Bisher trug der Browser stattdessen den Verweis davon.
- Anmelden über einen Anbieter (OIDC):
  - Mit Authelia ging es nur, wenn beim Client zwei Werte von Hand gesetzt waren. Jetzt findet Kvit selbst heraus, wo der Anbieter das Secret haben
    will, und fragt noch einmal ohne `offline_access`, wenn der Client das dort nicht darf.
  - Mit `OIDC_GRUPPEN` fragt Kvit jetzt selbst nach den Gruppen. Bei Authelia und Pocket ID musste dafür bisher `groups` in `OIDC_SCOPES` stehen. Darf
    der Client es dort nicht, bleibt alles wie bisher.
  - Kennt Kvit die Stelle nicht, die das Zertifikat ausgestellt hat, oder lehnt der Anbieter die Scopes ab, steht das jetzt da. Im Log nennt schon die
    erste Zeile den Grund.
  - Wer in Authelia gesperrt wurde, hieß in Kvit danach „Unbekannt“. Jetzt bleibt der Name.
- Wer sich beim Anbieter „admin“ nannte, sah in Kvit dessen Dokumente. Jetzt gilt der Name vom ersten Mal, solange es das Konto in Paperless gibt, und
  den von Kvits eigenem Konto nimmt nach dem Einrichten niemand mehr an.
- Wer aus der Gruppe in `OIDC_GRUPPEN` fällt, ist spätestens am nächsten Tag abgemeldet, wenn der Client beim Anbieter `offline_access` darf. Wessen
  Konto in Paperless abgeschaltet wird, den meldet Kvit nach fünf Minuten ab und lässt ihn nicht wieder herein. Ohne `OIDC_GRUPPEN` kommt jeder
  herein, den der Anbieter kennt. Darauf weist Kvit beim Start im Log hin.
- Zertifikate aus einer eigenen Stelle, etwa von Caddy mit `tls internal`, kennt Kvit mit `NODE_EXTRA_CA_CERTS`. Die Anleitung sagt, wie. Bisher hieß
  es nur, unter der Adresse antworte niemand.
- Fünf falsche Passwörter sperrten den Benutzernamen überall. Wer ihn kannte, sperrte die Person also auch zu Hause aus. Jetzt ist nur dort Pause, wo
  geraten wurde, und überall erst nach fünfzig Versuchen. Aus dem Internet zählt bei IPv6 der ganze Anschluss. Wer einen Proxy im Haus umgeht, teilt
  sich den Zähler nicht mehr mit den anderen.
- Ohne Anmeldung nimmt Kvit höchstens 100 kB an. Ist es aus dem Internet zu erreichen, ließ es sich bisher mit großen Anfragen zum Absturz bringen.
- Steht der Anbieter im Internet, holt Kvit das Profilbild nicht mehr aus dem Heimnetz.
- Meldet sich im selben Browser jemand anders an, kommt keine Vorschau eines fremden Belegs mehr aus dem Zwischenspeicher.
- Passwörter und Schlüssel stehen in keiner Fehlermeldung im Log mehr. `METRIK_URL` darf Name und Passwort enthalten (`http://name:passwort@server`),
  das ging bisher nicht.
- Steht im Passwort von `DATABASE_URL` ein / oder ?, das kodiert sein müsste, sagt Kvit das beim Start. Bisher stand im Log nur ein Fehler mit einem
  Stück davon.
- Das Beispiel mit Tailscale ist neu. Es ergänzt die normale Compose-Datei, braucht keinen Auth-Key und kommt nach einem Stromausfall von selbst
  wieder. Wer das alte benutzt, kann umsteigen oder ersetzt dort nur `sidecar_waechter.sh`: Den Stromausfall behebt erst die neue Fassung.
- Die Anleitung zeigt jetzt die Zeilen, mit denen ein Proxy in einem anderen Container Kvit erreicht, und sagt, dass „Abmelden“ nur für Kvit gilt,
  nicht beim Anbieter.

**Beim Update:** Meldet ihr euch über einen Anbieter an, sieh vorher in Paperless nach, ob eure Konten dort „Aktiv“ sind. Wessen Konto abgeschaltet
ist, den meldet Kvit jetzt ab. Sonst ist nichts zu tun, eine Migration gibt es nicht. Unter „Offen“ fehlt danach, was in Paperless schon ein Datum
unter „Erledigt am“ hat.

## 0.8.4 (2026-12-30)

- Wer die Compose-Datei neu lädt, bekommt eine bessere Sicherung:
  - Sie gehört, wem der Ordner `sicherungen` gehört. Bisher gehörte sie root und ließ sich ohne `sudo` nicht kopieren. Hat Docker den Ordner angelegt,
    braucht es einmal `sudo chown -R "$USER" sicherungen`.
  - War der Rechner zwischen 3 und 4 Uhr aus, holt Kvit sie nach. Bisher gab es an dem Tag keine.
  - `sicherung jetzt` geht mehrmals am Tag. Bisher brach es ab, wenn die Nacht schon gesichert war, und vor einem Update fehlte der ganze Tag.
  - Die sieben jüngsten bleiben immer. Bisher löschte die erste Nacht nach fünf Wochen Pause alle anderen, genauso wie eine Uhr, die vorging.
  - War die Platte beim letzten Schritt voll, hieß es „gesichert“, obwohl sich der Stand nicht zurückspielen ließ. Jetzt fällt es auf, und die Nacht
    versucht es wieder.
  - Mit `SICHERUNGEN` in der `.env` liegt sie in einem anderen Ordner, etwa auf einer zweiten Platte oder einer Freigabe.
  - Der Dienst hält sofort an. Bisher wartete Docker bei jedem Anhalten zehn Sekunden auf ihn.
  - Zurück geht es auch auf demselben Rechner. Mit `ersetzen` am Ende sichert der Befehl zuerst, was jetzt da steht, und spielt dann den alten Stand
    ein. Bisher brach er ab, und die Anleitung nannte keinen Weg. Ohne `ersetzen` sagt er nur, ob der Stand in Ordnung oder beschädigt ist.
- Die neue Compose-Datei läuft ab Docker 24 und Compose 2.20, das sind die Fassungen auf einer Synology. Bisher brauchte es 25 und 2.24.
- Mitteilungen aufs iPhone kamen nicht an, wenn Kvit unter einem Namen läuft, den es nur zu Hause gibt, etwa `https://nas.local:3400`. Apple nimmt ihn
  nicht als Kontakt an. Ohne eigenen `VAPID_SUBJECT` nennt Kvit jetzt `https://github.com/bryggers/kvit`. Lehnt ein Push-Dienst ab, steht seine
  Antwort im Log.
- Fiel beim allerersten Start der Strom aus, kam Kvit danach auch mit `docker compose up -d` nicht mehr hoch. Die neue Datenbank steht jetzt gleich
  ganz auf der Platte.
- Auf einer sehr langsamen SD-Karte brach der allererste Start ab, weil Docker nur 80 Sekunden auf die Datenbank wartete. Jetzt wartet es gut fünf
  Minuten.
- Ein zweiter Ordner auf demselben Rechner ist dieselbe App: `docker compose up -d` übernimmt dort die echte Datenbank, `docker compose down -v`
  löscht sie. Die Anleitung warnt jetzt davor und sagt, wie man eine Sicherung stattdessen prüft.
- Auf Fedora mit dem Docker von dort entstand nie eine Sicherung: SELinux ließ den Dienst nicht in den Ordner. Das Beispiel mit Tailscale startete
  dort gar nicht. Beides geht jetzt.
- Steht Docker auf dem Protokoll journald, startet Kvit jetzt auch. Bisher brach es dort ab.
- In Portainer startet die Compose-Datei mit `ENV_DATEI=stack.env`, und jeder Wert kommt an. Bisher startete Kvit dort nicht. Wie es mit Portainer und
  Dockge geht, steht in der gemeinsamen Anleitung.
- Mit `KVIT_PORT=127.0.0.1:3400` startet Kvit auch ohne `ORIGIN`.
- Eine Anmeldung hält 90 Tage ohne Benutzung. Bisher waren es je nach Zeitpunkt nur 45.
- Beim Start schreibt Kvit nichts mehr ins Log, das wie ein Fehler aussieht.
- Öffnete man Kvit unter einer anderen Adresse als der aus `ORIGIN`, stand nach dem Absenden nur ein englischer Satz da. Jetzt steht auf der Seite,
  welche Zeile in die `.env` gehört oder welche Adresse die richtige ist.
- Verlor Kvits Konto in Paperless den Superuser, hielt Kvit alles für gelöscht, was einer Person gehört, und vergaß offene Überweisungen und Haken.
  Jetzt bleibt es stehen.
- Liegen in Paperless noch hunderte Dokumente im Eingang, liest Kvit nach dem Einrichten zuerst, was heute kommt. Bisher kam es als Letztes dran, bei
  tausend alten nach etwa einer Stunde.
- Kamen mehr als fünf Belege auf einmal, die Kvit nicht lesen konnte, etwa Rechnungen ohne KI, hieß es „Nichts davon musst du erledigen.“ Jetzt zählt
  mit, was du dir ansehen sollst.
- War die KI länger als zwei Wochen gestört, blieb für immer ungelesen, was am Anfang dazukam. Jetzt versucht Kvit es 90 Tage lang, und sobald sie
  wieder liest, ist gleich alles dran.
- Hat Kvit einen Beleg nicht selbst gelesen, etwa ohne KI, steht der Titel aus Paperless da. Bisher hieß jeder „Dokument“ oder „Rechnung“.
- Liest die KI nicht, steht unter Einstellungen › Verbindungen, warum. Bisher fiel ein abgelaufener Schlüssel nirgends auf.
- Wer nur Offenes mitbekommt, erfährt jetzt auch, wenn Kvit etwas nicht lesen konnte, und findet es unter „Neu“, bis es jemand ansieht. Vielleicht
  steht eine Frist darin.
- Gilt der Token von Paperless nicht mehr oder ist Kvits Konto dort kein Superuser mehr, steht das da. Bisher hieß es, Paperless antworte nicht,
  oder es stand gar nichts da.
- Ab Docker 25 gilt Kvit beim Start nach wenigen Sekunden als gesund statt nach einer halben Minute. Wer alle vier Apps nach der gemeinsamen Anleitung
  startet, wartet entsprechend kürzer.
- Die Anleitung nennt den Weg zurück auf demselben Rechner, den Port hinter einem Proxy und die Zeitgrenze von Traefik bei großen PDFs.

**Beim Update:** Einmal die [Compose-Datei erneuern](betrieb.md#die-compose-datei-erneuern). Sonst bleibt es bei der bisherigen Sicherung. Eine
Migration gibt es nicht.

## 0.8.3 (2026-12-29)

Wer von 0.8.1 kommt, bekommt 0.8.2 gleich mit, das hatte kein eigenes Release. Einzustellen ist nichts, und eine Migration gibt es nicht.

- Über http steht bei den Mitteilungen, dass sie https brauchen. Bisher stand dort der Weg zum Home-Bildschirm, und der hilft dann nicht.
- Die Anleitung erklärt das gemeinsame Docker-Netz mit Styr, auch mit Tailscale-Sidecar. `docker/sicherung/backup_run.sh` nimmt jetzt auch die `docker-compose.override.yml` mit. Das Skript steckt nicht im Abbild, wer damit sichert, holt es einmal neu.

## 0.8.2 (2026-12-28)

- **Der Titel eines Bereichs steht auf der Höhe des Profilbilds.** Bisher stand er eine Zeile tiefer, jetzt passt mehr auf den Schirm. In der Ablage
  ist „Auswählen“ dafür nach rechts gerückt, neben das Plus.

## 0.8.1 (2026-12-28)

- Der einmalige Einrichtungslink öffnet das Formular auch im bereits geöffneten Tab.
- Im Lesemodus zeigt Kvit auf dem Beleg, welche Angaben sich in Kvit berichtigen lassen.
  Aktionen, die das Archiv ändern würden, entfallen auch bei der Mehrfachauswahl.

## 0.8.0 (2026-12-28)

- **Erster Start.** Ein einmaliger Link vom Server öffnet die Einrichtung von Paperless. „Nur lesen“ ist voreingestellt.
  Bestehende Installationen mit Adresse und Token in der Umgebung starten wie gewohnt.
  Die Einstellungen und die Verbindung mit Styr nennen den gewählten KI-Anbieter.

- **Lesen ohne Claude.** Ohne KI erkennt Kvit Zahlungsdaten in XRechnungen, ZUGFeRD und GiroCodes.
  Für Dokumenttexte und Bonbilder lassen sich auch OpenAI und eigene Server wie Ollama
  [einrichten](betrieb.md#lesen-mit-und-ohne-ki). Der bisherige Claude-Schlüssel genügt weiter.

- 2026-12-28: **Installation mit Docker Compose.** Die Standarddatei sichert nachts die Datenbank
  und die Schlüssel. Einstellungen stehen in `.env`. Apps auf demselben Rechner finden sich
  auch über ihre Standardports. Die Dateien fürs Anklopfen kommen aus Pleje.
- Kvit gibt es fertig gebaut für amd64 und arm64: `ghcr.io/bryggers/kvit`. Zum Installieren genügen die Compose-Datei und eine `.env`, das
  Repo braucht man nicht mehr.
- Die mitgelieferte Compose-Datei nimmt Port 3400 statt 3000, den auch Styr hatte. Wer die Datei neu holt und bei 3000 bleiben will,
  schreibt `KVIT_PORT=3000` in die `.env`.
- In der Vorlage für die Einstellungen stand, Lohnabrechnungen blieben immer im Haus. Das gilt nur, wenn sie in Paperless diesen Typ haben.

## 0.7.3 – 2026-12-28

- Wer unter „Was du mitbekommst“ kurz auf „Nur, wenn etwas zu tun ist“ stellte und wieder zurück, fand „Neu“ leer vor. Kvit hielt alles für
  gesehen, was vor dem Umschalten kam. Jetzt steht wieder da, was noch keinen Haken hat.
- Wählt jemand zum ersten Mal „Jedes neue Dokument“, bleibt stehen, was schon unter „Neu“ stand. Auch das verschwand bisher.

**Beim Update:** eine Migration (`0005`), eine Spalte. Was bei der ersten Person eines Haushalts durch das Umschalten verschwunden war, steht
danach wieder unter „Neu“, soweit es keine neunzig Tage her ist. Bei den anderen ist nicht mehr zu erkennen, ob etwas fehlt. In der Ablage
steht alles.

## 0.7.2 – 2026-12-28

- **Dunkles Symbol für den Home-Bildschirm.** Wer das Symbol auch im hellen Stil dunkel haben möchte,
  öffnet in Safari `/dunkel/farbe.html` und fügt das Zeichen in der App-Farbe hinzu.
  Das bisherige Symbol bleibt unverändert.

**Beim Update:** keine Migration.

## 0.7.1 – 2026-12-28

- Am iPhone und iPad bleiben abgehakte Belege an ihrer Stelle, bis zweieinhalb Sekunden niemand mehr einen Kreis antippt, und gehen dann
  zusammen. Bisher rückte die Liste nach jedem einzelnen nach, und wer mehrere nacheinander abhakte, verlor dabei Tipps. Ist keiner mehr
  übrig, gehen sie sofort.
- So lange nimmt noch ein Tipp auf denselben Kreis den Haken zurück.
- Trifft nach „Überwiesen“ noch eine ältere Liste ein, etwa beim Zurückgehen mit schwachem Netz, steht die Rechnung dort nicht wieder
  offen da.
- Lädt die Liste nach, während die Maus schon auf dem nächsten Kreis liegt, bleiben die Zeilen stehen. Bisher ging der Klick dann verloren.

**Beim Update:** keine Migration.

## 0.7.0 – 2026-12-28

- Die Ablage lässt sich nach Absender, Art, Jahr und Thema eingrenzen, auch zugleich. Jede Auswahl sagt, wie viel dahintersteht. Themen
  sind die Tags aus Paperless.
- Die Suche hat einen eigenen Knopf. Sie findet Wortteile, Beträge und Tage, sucht im Text und zeigt die Stelle, an der es steht. Auf dem
  Dokument ist sie gelb.
- Neu ist **Ausgaben**: was auf den Rechnungen und Belegen eines Jahres zusammenkommt, was regelmäßig abgeht, seit wann es teurer ist
  und wohin das meiste ging. PayPal-Beleg und Rechnung zählen zusammen einmal, Rückzahlungen gehen ab.
- Berichtigen lässt sich jetzt jedes Dokument, auch eins von vor Kvit, dazu sein Titel und seine Themen. „Alles von …“ führt zu allem
  vom selben Absender.
- Mehrere Dokumente auf einmal: Themen zuordnen, teilen, in den Papierkorb.
- Hinzufügen: ein Papier fotografieren, Blatt für Blatt, oder PDFs auswählen. Am Mac geht auch Hineinziehen.
- Wegwerfen heißt Papierkorb von Paperless, und gleich danach gibt es „Rückgängig“. Was noch offen ist, lässt sich nicht wegwerfen.
- Am Mac geht es mit den Pfeiltasten durch die Liste neben dem Dokument, und 1 bis 5 führen in die Bereiche.
- Die Ablage steht auch da, wenn Paperless gerade nicht antwortet. Eine Wahl gilt sofort, auch wenn die Liste dazu noch unterwegs ist.
- Las Paperless gerade einen Stapel ein, stand Abgehaktes nach einer Minute wieder unter „Neu“. Jetzt wartet Kvit, bis der Haken dort
  angekommen ist.
- Nimmt jemand in Paperless einen alten Beleg für sich, sehen ihn die anderen nach einer Minute nicht mehr. Bisher konnte das eine
  Stunde dauern.
- Bei Lohn und anderem Vertraulichen fehlt in den Angaben jetzt die Zeile „Betrag“. Dort stand „keiner“, und wer einen eintrug,
  überschrieb in Paperless den richtigen.

**Beim Update:** keine Migration. Ein Proxy vor Kvit muss Dateien bis 64 MB durchlassen, sonst scheitert das Hinzufügen
([betrieb.md](betrieb.md#https)). Hat das Konto von Kvit in Paperless nicht alle Rechte, braucht es zum Hinzufügen und Wegwerfen
`add_document` und `delete_document`.

## 0.6.0 – 2026-12-28

- Styr verbinden, ohne einen Schlüssel zu kopieren: Steht es nebenan, erscheint es in den Einstellungen unter „Gefunden“. „Verbinden“
  antippen, dort die Zahl vergleichen und erlauben. Aus Styr geht es genauso, dann fragt Kvit. Von Hand geht es weiter wie bisher.
- Der Schlüssel, den Kvit dabei bekommt, öffnet in Styr nur die Kassenbons. Ein kopierter darf dort mehr. Den engeren bekommt, wer trennt und
  neu anklopft.
- Trennt jemand in Styr, steht es auch hier nicht länger als verbunden da, und umgekehrt, auch wenn Styr in dem Augenblick neu startet.
  Offene Einstellungen zeigen es gleich, egal auf welchem Gerät es geschah.
- Läuft die Anmeldung ab, während Kvit offen ist, steht beim nächsten Tipp „Du bist nicht mehr angemeldet“ statt „Das ging nicht“.

**Beim Update:** keine Migration. Neue Variable, freiwillig: `EIGENE_ADRESSE`.

## 0.5.1 – 2026-12-27

- Wer zügig untereinander abhakte, traf oft die Rechnung darunter: Die Zeilen rücken nach, und unter der Maus liegt schon die nächste.
  Jetzt zählt auf eine Zeile, die eben gerückt ist, kein Klick, auch wenn jemand anderes sie bewegt hat. Und solange die Maus nach einem
  Haken unterwegs ist oder auf dem nächsten Kreis liegt, bleiben alle stehen.
- Ein Doppelklick auf „Verbindung trennen“ trennte Styr sofort. Jetzt gilt die Rückfrage erst, wenn man sie lesen konnte.
- Ein Doppelklick gilt überall dem, was der erste Klick traf, und eine gehaltene Taste drückt einmal. Escape bricht das Ziehen einer Zeile ab.
- Stand ein Blatt offen und führte eine Mitteilung zu einem anderen Beleg, blieb das Blatt des ersten stehen. Jetzt geht es vorher zu.
- Kommt „Rückgängig“, während ein Blatt offen ist, lässt es sich auch dort drücken. Geht das Blatt erst danach auf, wartet der Hinweis darunter.
- Wer Absender oder Datum leert und sichert, erfährt, dass etwas fehlt. Bisher ging das Blatt zu, und es blieb beim Alten.
- „Dokument vergrößern“ zeigt auch im breiten Fenster die angeklickte Stelle.
- `/` springt auch auf einer deutschen Tastatur in die Suche. Nach dem Kreuz im Suchfeld und nach einem Vorschlag schreibt man gleich weiter.
- Hängt die Leitung beim Anmelden, sagt Kvit das nach 25 Sekunden. Bisher stand der Knopf über eine Minute grau da.
- Fällt eine Datei ins Fenster, öffnet der Browser sie nicht mehr anstelle von Kvit. Gedruckt wird nur der Inhalt, ohne Seitenleiste.

## 0.5.0 – 2026-12-27

- Kassenbons in den Vorrat: Ist Styr verbunden, liest Kvit, was auf einem Bon steht, und räumt es dort mit einem Tipp ein. Was nicht stimmt
  oder neu ist, tippt man an, Styr merkt es sich für jeden Bon aus dem Laden. „Rückgängig“ nimmt alles zurück.
- Verbunden wird unter Einstellungen › Verbindungen › Styr. Dort lässt sich auch einschalten, dass Kvit Bekanntes gleich einräumt.
- Das Bild eines Kassenbons geht dafür an die Claude-API. Ohne Verbindung zu Styr geschieht das nicht.
- Ohne Absender in Paperless steht an einem Bon der Laden. Fand die Texterkennung keinen Betrag, kommt er vom Bon.

**Beim Update:** eine Migration (`0004`), eine Tabelle.

## 0.4.2 – 2026-12-27

- Wer die Seite wechselte, während Kvit nachlud, ließ es noch einmal nach der Seite fragen, die er gerade verließ. Jetzt wartet es,
  bis er da ist.

## 0.4.1 – 2026-12-27

- Ging das Blatt mit den Einstellungen zu, während Kvit nachlud, etwa gleich nach dem Aufwachen, blieb dahinter der alte Stand
  stehen, zum Beispiel „heute“ von gestern.
- Reißt am iPad oder Mac in den Einstellungen die Verbindung gleich nach einer Änderung ab, bleibt die Seite stehen. Bisher lud sie
  ganz neu.
- Kommt die Verbindung zu Paperless zustande, während Kvit gerade fragt, ob es die Änderungen verwerfen soll, geht die Frage mit
  dem Blatt zu. Bisher blieb sie allein stehen.
- Lange Listen gehen etwas schneller auf.

## 0.4.0 – 2026-12-26

- Wo Paperless steht und mit welchem Token, lässt sich jetzt in der App ändern: Einstellungen › Verbindungen › Paperless. Bisher ging
  das nur auf dem Server. Kvit sichert es erst, wenn Paperless damit antwortet und dort dieselben Dokumente liegen. Ändern kann es, wer
  in Paperless Superuser ist.
- Gilt der Token nicht mehr, steht das in den Einstellungen. Bisher hieß es auch dann „antwortet nicht“.

**Beim Update:** eine Migration (`0003`), eine Tabelle. `PAPERLESS_URL` und `PAPERLESS_TOKEN` bleiben in der `.env`, damit fängt Kvit
an. Was man dort später ändert, geht dem aus der App vor. Geht es zurück auf 0.3.8, vorher Adresse und Token aus der App in die `.env`
schreiben: Die alte Fassung kennt nur die.

## 0.3.8 – 2026-12-26

- Kommt vor der Frist ein Bankfeiertag, sagt die erste Erinnerung, bis wann es noch reicht: „Bitte heute noch überweisen, danach ist
  Feiertag.“ Bisher stand dort „Noch 4 Tage Zeit“, obwohl die Bank danach zu hat.

## 0.3.7 – 2026-12-26

- Nach neunzig Tagen gilt etwas von selbst als gesehen. Bisher blieb für immer in „Neu“, was jemand nie abhakt, meist bei dem, dessen
  Rechnungen die andere Person bezahlt. Zu Überweisendes steht weiter in „Offen“. In Paperless geht dabei wie bei jedem Haken das
  Eingangs-Tag weg. Wer etwas dort zurücklegt oder den Haken zurücknimmt, hat es wieder neunzig Tage lang. Was Kvit nicht lesen konnte
  („Bitte ansehen“), bleibt stehen, bis es jemand ansieht. Tage, an denen Kvit stand, zählen nicht mit.

**Beim Update:** eine Migration (`0002`), eine Spalte. Die neunzig Tage beginnen damit für alles neu.

## 0.3.6 – 2026-12-25

- Wer sich mit seinem Konto aus Paperless anmeldet, hat dort jetzt so hohe Felder wie überall sonst in Kvit.

## 0.3.5 – 2026-12-25

- „Erledigt“ hört nicht mehr nach hundert auf, ältere kommen beim Rollen nach.
- Die Ablage bleibt, wo sie war, auch wenn man kurz in einen anderen Bereich schaut, und beim schnellen Rollen ist der nächste Teil
  schon da.
- Ein langes Dokument zeigt alle Seiten, nicht nur die ersten dreißig.

## 0.3.4 – 2026-12-25

- Ein zweiter Tipp auf „Rückgängig“ öffnet nicht mehr, was darunter liegt.
- Am iPad ist die Zahl am ausgewählten Bereich wieder zu lesen, sie stand grau auf der Farbe. Unter kleinen Blättern ist kein leerer
  Streifen mehr, und in der schmalen Leiste steht der Vorname statt eines abgeschnittenen Namens.

## 0.3.3 – 2026-12-25

- Mit VoiceOver ist jetzt auch zu hören, was Kvit bei offenem Blatt ansagt. Bisher ging es verloren.

## 0.3.2 – 2026-12-25

- Liegen vor der Frist Bankfeiertage, erinnert Kvit früher an die Überweisung: an eine Rechnung zum 4. Januar am 31. Dezember statt
  an Neujahr. So ist das Geld noch rechtzeitig da.
- Liegt ein Datum mehr als etwa zehn Monate zurück oder voraus, steht das Jahr dabei: unter „Erledigt“, in den Treffern der Suche, bei
  Fristen und am Beleg. Vorher stand der 29. Dezember 2025 dort wie der von diesem Jahr.
- „Bitte bis 8. Januar“ ohne Jahr, im Dezember geschrieben: Liest die KI dabei das falsche Jahr, nimmt Kvit den nächsten 8. Januar.
  Vorher fiel die Frist weg.
- Blätter laufen beim Öffnen an, statt loszuspringen. Auf kleinen Schirmen kam ein langes Blatt manchmal leer herein und füllte sich
  erst, als es stand.
- Beim Seitenwechsel wird der Text dicht über der Leiste nicht mehr kurz scharf. Wer aus den Einstellungen auf eine Seite geht und
  zurück, sieht eine Bewegung statt zwei.
- Kommt das Bild eines Belegs etwas später, blendet es ein. Vorher sprang es hinein.

## 0.3.1 – 2026-12-25

- Absender werden nicht mehr mitten im Wort getrennt, wenn das Wort in die nächste Zeile passt: „Tierversicherung / Weser“ statt
  „Tierversicherung We- / ser“.
- War das Netz nur eine Sekunde weg, blieb in Chrome und auf Android ein Tipp manchmal bis zu zwanzig Sekunden ohne Wirkung. Safari
  und das iPhone waren nicht betroffen.
- Nach einem Seitenwechsel wird der Text dicht über der Leiste weich unscharf, statt auf einmal umzuspringen.
- Der Hinweis unten sitzt ohne „Rückgängig“ gerade in seiner Kapsel und hebt sich im Dunkeln von einem offenen Blatt ab.

## 0.3.0 – 2026-12-25

**Kvit sieht aus und bewegt sich wie eine App von iOS 27**

- Karten sind runder, Trennlinien enden vor dem Rand, Überschriften, Schalter und Umschalter haben die Maße von iOS.
- Tippt man auf den Ausschnitt, fährt er in die ganze Seite auf und beim Schließen wieder zurück.
- Die angetippte Zeile bleibt grau, bis der Beleg da ist, und blendet beim Zurückkommen aus. Dauert ein Wechsel länger als
  0,8 Sekunden, dreht sich oben ein Kringel.
- Jeder Bereich merkt sich zehn Minuten lang, wo man war. Noch ein Tipp auf ihn führt an seinen Anfang.
- Lange Absender brechen um, statt abgeschnitten zu werden.
- „Betrag“ und „Absender“ öffnen gleich mit Tastatur, das Alte ist markiert. „Sichern“ ist grau, solange nichts geändert ist.
- Dieselbe Sache heißt überall gleich: „Erneut versuchen“, „Keine Verbindung zu Kvit.“, „Dieses Dokument gibt es nicht mehr.“ Zahl und
  Einheit bleiben in einer Zeile, und kein Absatz endet mit einem einzelnen Wort.
- Ist ein Beleg offen und man sieht kurz woanders nach, bleibt ein schon abgebrochenes Nachladen nicht mehr im Weg.

## 0.2.1 – 2026-12-25

**Haken**

- Ein Haken geht nicht mehr verloren. Wer „Überwiesen“ antippte und in der nächsten halben Sekunde woandershin, sah den
  Haken, aber gesichert war nichts. Jetzt geht der Auftrag mit dem Tipp hinaus, und Fehler und „Rückgängig“ kommen auch
  auf der nächsten Seite noch an. Kommt acht Sekunden lang keine Antwort, sagt Kvit es und sieht nach.
- „Rückgängig“ nimmt nur den eigenen Haken zurück. Hatte inzwischen die andere Person überwiesen, verschwand bisher ihrer,
  und die Rechnung stand wieder unter „Offen“.
- Kommt am iPad oder Mac ein anderer Beleg, während man „Überwiesen“ gedrückt hält, hakt das Loslassen nicht mehr den ab.
- Nach dem Abhaken am Beleg steht sofort da, dass überwiesen ist, und der GiroCode ist zu. Bei schlechtem Empfang blieb er
  offen, bis frische Daten kamen. Ebenso die Summe über „Offen“.
- Wer beim Start schon tippt, hat getippt. Bisher ging alles verloren, bis die App geladen war.
- Öffnen beide denselben GiroCode, sehen es beide. Wer als Zweites kam, las „ist auch gerade dran“ bisher nur einen
  Augenblick lang, und beide hätten zahlen können.
- Solange unklar ist, ob ein Haken ankam, bleibt der GiroCode zu.

**Ohne Netz bleibt Kvit stehen**

- Tippte man ohne Netz auf einen anderen Bereich, wich bisher die ganze App einer leeren Seite „Keine Verbindung“, ohne
  Leiste und ohne Weg zurück. Jetzt steht da, was dort zuletzt stand, mit der Uhrzeit dazu. War man dort noch nicht oder
  hat sich seitdem etwas geändert, bleibt Kvit, wo es ist, und sagt warum.
- Eben aufgewacht ist das Netz oft ein, zwei Sekunden später da. So lange versucht es Kvit, und der Tipp gilt.

**VoiceOver.** Zu sehen ist kein Unterschied.

- Wer einen Beleg abhakt, hört, was daraus wurde, und steht danach auf dem nächsten. Bisher begann VoiceOver wieder oben
  auf der Seite. Nach „Rückgängig“ steht man wieder auf dem Beleg.
- Zu hören ist jetzt auch, dass jemand anderes gerade dran ist oder schon überwiesen hat, und wenn unklar ist, ob ein
  Haken ankam.
- Der Kreis heißt „Als überwiesen abhaken“. „Überwiesen“ klang, als wäre es das schon.
- Jede Seite beginnt mit ihrem Titel, nicht mit der Leiste unten. „Heute, 6 Dokumente“ ist ein Satz.
- Neu laden geht auch ohne Ziehen: Am Ende der Seite findet VoiceOver „Aktualisieren“.

**Bedienung**

- Bedient sich am iPhone wie eine App von iOS, am Aussehen ändert sich nichts. Blätter und Zeilen folgen dem Finger, federn
  und lassen sich mitten in der Bewegung greifen. Zurückwischen bei offenem Blatt schließt nur das Blatt. Die Leiste unten
  bleibt beim Seitenwechsel stehen. Abhaken ist wieder zu spüren, seit iOS 26.5 war es stumm.
- Zeilen gleiten in „Neu“ und „Offen“, statt zu springen. Tipps auf eine Zeile, die gerade nachrückt, zählen nicht.
- Das Profilbild steht wieder über den Einstellungen und schließt sie. Es war hinter dem Blatt verschwunden.
- Bei großer Schrift, quer und mit „Kontrast erhöhen“ ist wieder alles zu lesen und zu treffen.

**Frische Daten**

- Fällt das Netz beim Nachladen aus, bleibt die Seite stehen, statt „Keine Verbindung“ zu weichen, samt dem, was in einem
  Blatt schon getippt war.
- Was die andere Person tut, während eine Seite noch lädt, fehlt danach nicht mehr.
- Im Hintergrund ruht die Verbindung, beim Aufwachen ist der Stand schneller da.
- Nach einem Update holt sich eine offene App die neue Fassung beim nächsten Tipp selbst. Bisher blieb die alte, bis jemand
  sie wegwischte.
- Bekommt ein Dokument einen ganz neuen Absender, steht er in der Ablage sofort da. Bisher hieß es bis zu fünf Minuten lang
  „Ohne Absender“.

## 0.2.0 – 2026-12-25

Kvit läuft jetzt auch in anderen Haushalten, ohne dass jemand am Code dreht. Wer es schon hatte, merkt
davon nichts: gleiche Anmeldung, gleiche Knöpfe, gleiche Felder, keine Migration.

**Anmelden**

- Ohne OpenID Connect gilt das Konto aus Paperless, auch mit zweitem Faktor. Nach fünf falschen
  Versuchen ist Pause. Wer in Paperless gesperrt wird, ist nach wenigen Minuten auch hier draußen.
- Wechselt ein Haushalt den Weg, enden die alten Sitzungen beim Start. Die Haken bleiben.
- Ist OpenID Connect nur halb eingerichtet, startet Kvit nicht und sagt, was fehlt.

**Fremde Bestände**

- Die Ablage zeigt die Dokumenttypen, die es in Paperless gibt, auch auf Englisch. Bisher passten die
  Knöpfe nur zu festen Namen und führten sonst ins Leere.
- Vertrauliches erkennt Kvit auch als Gehaltsabrechnung, Bezügemitteilung oder Payslip, ebenso einen
  Typ, dessen Namen es nicht lesen darf. `KI_OHNE` ergänzt das jetzt, statt es zu ersetzen: Wer
  „Arztbrief“ einträgt, gibt damit nicht mehr den Lohn frei.
- Eine Summe im Titel einer Lohnabrechnung steht nicht mehr in der Liste und nicht in der Mitteilung.
- Zusatzfelder lassen sich umbenennen oder weglassen (`FELD_BETRAG`, `FELD_FAELLIG`,
  `FELD_ERLEDIGT`). Ein gleichnamiges Feld von anderer Art lässt Kvit in Ruhe.
- IBANs aus allen 44 Ländern im SEPA-Raum, bisher aus 18. Beträge auch in Schweizer Schreibweise
  („CHF 1'234.50“).
- Textdateien und anderes, wovon Paperless keine PDF-Fassung hat, zeigen seine Miniatur. Bisher blieb
  das Bild leer.
- Ist Paperless zu alt, sagt Kvit das, statt nur „406“ zu melden.

**Betrieb**

- `docker/`: eine Compose-Datei mit Datenbank, ein Beispiel für Tailscale, eine Sicherung.
- `/metrics` für Prometheus, mit `METRIK_SCHLUESSEL`.

## 0.1.5 – 2026-12-24

- Ein Tipp auf eine Mitteilung öffnet am iPhone und iPad jetzt den Beleg, auch wenn Kvit schon
  läuft. Bisher kam es dann nur nach vorn und zeigte, was zuletzt offen war
  ([WebKit 268797](https://bugs.webkit.org/show_bug.cgi?id=268797)). Ab iOS 18.4, und erst, wenn
  Kvit am iPhone einmal ganz geschlossen und neu geöffnet wurde.
- Lag Kvit stundenlang im Hintergrund, lässt iOS das Ziel manchmal trotzdem fallen. Dann steht
  unten „Zuletzt gemeldet: …“ mit „Ansehen“. Was schon abgehakt ist, bietet Kvit nicht mehr an.
- Kommt zu einem Beleg etwas Neues, geht die ältere Mitteilung weg. iOS ließ „Bitte überweisen“
  neben „hat überwiesen“ liegen.

## 0.1.4 – 2026-12-24

- Die Leiste unten sitzt am iPhone fest in der Mitte. In Hus, das dieselbe hat, lag einmal ihre linke Hälfte neben dem
  Schirm: Safari hatte die Verschiebung, mit der sie zentriert war, doppelt gerechnet. Jetzt kommt sie ohne aus.

## 0.1.3 – 2026-12-24

- „Paperless“ am Beleg öffnet vom Home-Bildschirm aus Safari statt eines Fensters innerhalb
  von Kvit, in dem man nicht angemeldet war. Ab iOS 17, im Browser ändert sich nichts.

## 0.1.2 – 2026-12-24

Ein Durchgang nur gegen Fehler, mit Tests zu jedem Punkt.

**Rechnungen, die still aus „Offen“ verschwanden**

- Las man eine doppelte Rechnung noch einmal oder löschte das Original in Paperless, hielten
  sich beide für die Kopie, und keine stand mehr da.
- Monatsrechnungen mit gleichem Betrag und immer derselben Kundennummer, etwa von der
  Musikschule, galten ab dem zweiten Monat als Kopie. Als Kopie gilt jetzt nur noch, was
  weniger als eine Woche auseinanderliegt.
- „Noch einmal lesen“ rechnete mit heute statt mit dem Tag, an dem der Beleg kam. Eine
  Rechnung mit langem Zahlungsziel galt damit als alt und fiel heraus.
- Was jemand berichtigte oder unter „Offen“ stellte, während Kvit noch las, war danach weg.
- War die Claude-API länger als zehn Minuten gestört oder das Guthaben leer, blieb die
  Rechnung für immer ungelesen. Jetzt versucht Kvit es bis zu zwei Wochen lang wieder.
- Eine alte Rechnung, deren Frist noch kommt, steht jetzt unter „Offen“, auch wenn Paperless ein
  falsches Belegdatum fand.
- Was jemand selbst unter „Offen“ gestellt hat, nahm „Noch einmal lesen“ dort wieder weg. Jetzt
  bleibt es, und nur ein sicherer Fund ändert noch etwas.
- Zwei Vereine mit demselben Betrag und demselben Zweck („Beitrag 2027“) galten als eine
  Rechnung.
- „Sollten Sie bereits bezahlt haben …“, der übliche Satz in Mahnungen, galt als bezahlt.
- Gehörte das Original in Paperless plötzlich nur noch einer Person, sah die andere die Rechnung
  nicht mehr. Jetzt rückt die Kopie nach, und eine Rechnung ist nie die Kopie einer Mahnung.

**Doppelt zahlen**

- Wer einen Scan abhakte, ehe er gemeldet war, bekam danach trotzdem „Bitte überweisen“, und
  die andere Person auch.
- „Noch einmal lesen“ öffnete eine bezahlte Rechnung wieder.
- Eine Mahnung sagt jetzt, ob die Rechnung noch offen ist oder wer sie wann abgehakt hat.
  Vorher hieß es nur „Liegt schon vor“.
- „Bitte überweisen“ geht nur noch hinaus, wenn es in dem Moment noch stimmt. Hatte jemand
  Sekunden vorher abgehakt, kam es bisher trotzdem.

**Beträge und Bankverbindung**

- Aus „53,1“ wurden beim Berichtigen 531,00 €. Jetzt 53,10 €, und was mehrdeutig ist, lehnt
  Kvit ab.
- Ein berichtigter Betrag konnte in Paperless vom alten wieder überschrieben werden.
- Eine BIC, die nicht auf dem Beleg steht, kommt nicht mehr in den GiroCode, und die IBAN des
  Kunden springt nicht für die der Firma ein.

**Zu zweit und mit Paperless**

- Abhaken genau während des Abgleichs ging verloren, oder das Dokument galt auch für die
  andere Person als gesehen.
- Der Posteingang in Paperless wurde nie leer, wenn die zweite Person später auf „Alles“
  wechselte oder Paperless beim Abhaken gerade nicht antwortete. „Erledigt am“ kommt dann
  ebenfalls nach.
- Nahm jemand einen alten Beleg in Paperless für sich, sah ihn die andere Person hier weiter.
- Ein Dokument, das Paperless nicht ausliefert, hielt alle anderen auf, auch ihre
  Mitteilungen. Eine Aufgabe, die dort hängen blieb, hielt alle Scans zurück.

**Der richtige Beleg**

- „Rückgängig“ und „Sichern“ trafen den Beleg, der gerade zu sehen war, nicht den, bei dem man
  getippt hatte. Wer nach „Überwiesen“ weiterging und dann „Rückgängig“ tippte, machte einen
  anderen, schon bezahlten wieder auf, und ein getippter Betrag landete beim falschen.
- Ruhte der Daumen auf einer Zeile und tippte ein zweiter Finger woanders, galt sie als
  überwiesen. Bricht das iPhone eine Wischgeste ab, löst sie nichts mehr aus.

**Mitteilungen**

- Riss die Verbindung zum Push-Dienst mitten in seiner Antwort ab, wartete Kvit für immer: Bis
  zum Neustart kam kein Dokument mehr an. Jetzt gilt er nach acht Sekunden als verstummt.
- Bei einer kurzen Störung dort versucht Kvit es gleich noch einmal.
- Stellte jemand eine Rechnung am selben Tag selbst unter „Offen“, fiel ihre erste Erinnerung aus.
- Der Schalter steht nur auf „an“, wenn Kvit dieses Gerät wirklich kennt. Hat der Push-Dienst es
  abgemeldet, meldet Einschalten es neu an.

**Am Bildschirm**

- Fehlt das Netz, bleibt der Beleg samt IBAN stehen, statt „Keine Verbindung“ oder „Bad Gateway“
  zu weichen. Kommt ein Tipp nicht an, springt der Haken zurück und Kvit sagt es, auch wenn das
  VPN aus ist.
- Nach einem Neustart oder Funkloch verbindet sich die offene Seite selbst wieder, statt still zu
  veralten.
- Lange Namen brechen um. Vorher schoben sie auf iPad und Mac IBAN und GiroCode aus dem Bild.
- Fotos statt PDFs waren verzerrt, und bei Kassenbons stand „Überwiesen“ weit unter dem
  Bildschirm. Wer viele Belege schnell nacheinander ansah, bekam Fehler statt Bilder.
- Die Ablage ließ nach einer Live-Meldung Dokumente aus, endete nach einem Aussetzer zu früh und
  sprang beim Zurückgehen an den Anfang. Wer dort tippte und gleich den Bereich wechselte, wurde
  zurückgeholt.
- Der GiroCode bleibt in der Größe, die der Standard erlaubt, auch bei vielen Umlauten. Ohne
  Empfänger oder Betrag gibt es keinen.
- Abmelden kam in Safari manchmal nicht an, die Mitteilungen waren trotzdem schon aus.
- Eine Frist ließ sich auf dem iPhone nicht leeren.
- „Paperless antwortet nicht“ verschwindet, sobald es wieder antwortet.
- „Offen“ zählt Rechnungen in fremder Währung und ohne Betrag richtig. In Erinnerungen bleiben
  Hauptwörter groß.
- Der Beleg steht auch da, wenn Paperless gerade nicht antwortet.

**Betrieb**

- **Migration 0001** ergänzt eine Spalte (`von_hand`). Die Fassung davor läuft auch damit.
- `PAPERLESS_TOKEN_DATEI` und `ANTHROPIC_API_KEY_DATEI` für Geheimnisse aus Dateien. Mit
  `PAPERLESS_NUR_LESEN` bleiben Haken stehen.

## 0.1.1

- Belege von vor Kvit: Die Seite des Belegs nimmt den Betrag wie die Liste aus dem Feld
  „Betrag“ in Paperless. Vorher sah sie nur in den Titel und zeigte sonst „fehlt“.
- Beträge in Dollar, Pfund und anderen Währungen im Titel werden erkannt. Vorher fielen sie weg,
  auch aus der zweiten Zeile.
- Gibt es bei einem alten Beleg keinen Betrag, etwa bei einem Brief, bleibt die Zeile weg.

## 0.1.0 – 2026-12-23

Erste Fassung: Neu, Offen, Ablage, Beleg mit Fundstellen, GiroCode, Mitteilungen für zwei
Personen, Erinnerungen, Berichtigen.
