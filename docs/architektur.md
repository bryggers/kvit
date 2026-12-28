# Architektur

## Der Weg eines Dokuments

Ein Lauf je Minute (`lib/server/takt.ts › lauf`):

1. **Aufnehmen** (`dokumente.ts › aufnehmen`): Was hat Paperless seit dem letzten bekannten
   Dokument dazubekommen? Der Stand steht im Merker `letztes_dokument`. War eine Seite weg,
   holt der nächste Lauf alles nach. Beim allerersten Lauf gilt alles Vorhandene als bekannt
   (Merker `erstes_dokument`); nur was dort noch im Posteingang liegt, kommt still dazu.
   Zurück sieht Kvit immer eine Stunde: Lesen in Paperless zwei zugleich ein, taucht die
   kleinere Nummer manchmal erst nach der größeren auf.
2. **Nachziehen**: Titel, Absender, Art, Datum, Besitzer und Eingangs-Tag, falls sie jemand in
   Paperless geändert hat. Jede Minute für alles, was frisch oder offen ist oder im Eingang
   liegt, einmal in der Stunde für jedes Dokument, das Kvit führt: Nimmt jemand einen alten
   Beleg in Paperless für sich, sieht ihn die andere Person auch hier nicht mehr. In
   Paperless gelöscht heißt hier auch gelöscht. Vorher fragt Kvit nach jedem einzeln nach,
   denn mit ihm gingen Haken und „erledigt“ verloren.
3. **Lesen** (`lesen/`): erst wenn die KI von Paperless ihren Titel gesetzt hat (Aufgaben
   `apply_ai_suggestions`), höchstens 15 Minuten nach dem Ablegen.
4. **Kassenbons** (`bons.ts`), nur wenn Styr verbunden ist: siehe unten.
5. **Melden** (`melden.ts`).

Klemmt ein Schritt, laufen die anderen trotzdem. Klemmt ein einzelnes Dokument, zählt das als
Versuch, und die übrigen kommen dran. Ist Paperless ganz weg, zählt nichts, und der nächste Lauf
macht dort weiter.

Nach zehn Versuchen kommt die Mitteilung ohne Einzelheiten. Aufgegeben ist das Dokument damit
nicht: War die Claude-API gestört oder das Guthaben leer, versucht Kvit es nach 1, 2, 4 und
8 Stunden und dann täglich wieder, zwei Wochen lang. Stellt sich dabei heraus, dass etwas zu
tun ist, kommt eine neue Mitteilung.

**Warum nachfragen statt Webhook?** Ein Webhook geht verloren, wenn Kvit gerade neu
startet. Die Nachfrage kostet eine kleine Anfrage je Minute und verliert nichts.

## Lesen

`regeln.ts` (feste Sätze) → sonst `ki.ts` (Claude) → immer `pruefen.ts`.

Die KI liefert zu Betrag, Zahlungsweise und Frist den Wortlaut mit. `pruefen.ts` lässt nur
durch, was am Text stimmt:

- Der Betrag steht da. Die IBAN hat eine richtige Prüfziffer **und** steht da. Jede Nummer
  im Zweck steht da. Die Frist steht da oder ergibt sich aus „innerhalb 14 Tagen“.
- „Überweisen“ bei einem Text, der von Abbuchung oder „bereits bezahlt“ spricht, wird
  „unklar“: Ein Mensch sieht nach. „Sollten Sie bereits bezahlt haben, …“ zählt dabei nicht,
  das steht in fast jeder Mahnung.
- Belege, die beim Ablegen älter als 45 Tage sind, werden keine Aufgabe, außer sie nennen
  eine Frist, die noch kommt. Wer alte Post einscannt, hat sie bezahlt.
- Was nach Lohn heißt und was in `KI_OHNE` steht, verlässt das Haus nicht (`arten.ts › geht_an_ki`).

Danach vergleicht Kvit die IBAN mit früheren Belegen des Absenders und sucht nach derselben
Rechnung, die schon einmal kam (Mail und Brief): gleicher Betrag, gleicher Zweck, derselbe
Absender oder dasselbe Konto und weniger als eine Woche auseinander. Ohne Nummer müssen
Absender, Datum und IBAN stimmen. Die zweite
ist dann eine Kopie ohne Aufgabe (`doppelt_von`). Lieber steht eine zu viel unter „Offen“ als
eine zu wenig, deshalb:

- Original ist nur, was selbst eine Aufgabe ist oder war und was alle sehen, die auch die
  Kopie sehen. Was schon eine Aufgabe ist, wird nie nachträglich zur Kopie.
- Fällt das Original weg, weil es in Paperless gelöscht ist, beim neuen Lesen doch keine
  Überweisung war oder dort jetzt jemandem gehört, rückt eine Kopie nach, offen oder erledigt
  wie das Original: zuerst eine, die alle sehen, sonst die älteste. Darüber entscheidet immer
  nur eine Transaktion zugleich.
- Eine **Mahnung** gehört bis zu 180 Tage lang zu einer Rechnung, die älter ist als sie. Ist
  die noch offen, bleibt es bei der einen Aufgabe, und alle bekommen Bescheid, unter derselben
  Marke wie zur Rechnung. Ist sie schon abgehakt, wird die Mahnung eine eigene Aufgabe und sagt
  dazu, wer die Rechnung wann abgehakt hat. Eine Rechnung ist nie die Kopie einer Mahnung: Was
  in derselben Woche kommt, ist die nächste Monatsrechnung.

**Noch einmal lesen** ändert erst etwas, wenn das Ergebnis da ist, und rechnet mit dem Tag, an
dem der Beleg kam. Abgehakt bleibt abgehakt. Was jemand berichtigt, während Kvit noch liest,
gilt mehr als das Gelesene. Was jemand selbst unter „Offen“ gestellt hat, nimmt kein Lesen dort
wieder weg (`von_hand`), und was Kvit dorthin gestellt hat, nur eines, das etwas Sicheres findet
(`dokumente.ts › sichern`).

**Fundstellen** (`seiten.ts`): Aus der durchsuchbaren PDF-Fassung von Paperless zeichnet
pdf.js die Seiten und liefert die Textläufe mit Lage. Gesucht wird ohne Leerraum, weil
Texterkennung und PDF ihn verschieden setzen.

## Fremde Bestände

Dokumenttypen heißen in jedem Paperless anders. `arten.ts` kennt die üblichen Namen für Rechnungen,
Belege, Briefe, Verträge und Lohn, auf Deutsch und Englisch, und immer nur ganze Namen. Daran hängen
die Knöpfe der Ablage, was ohne KI „bitte ansehen“ heißt und was vertraulich ist. Zusatzfelder
heißen, wie die Umgebung sagt; ein gleichnamiges von anderer Art fasst Kvit nicht an
(`paperless.ts › feld_nummer`).

## Verbindung zu Paperless

Adresse und Token stehen in der Tabelle `zugang`, sonst gilt die Umgebung (`zugang.ts`). In den Einstellungen ändert sie
`einrichten.ts`:

- **Nur derselbe Bestand.** Haken, Fristen und „erledigt“ hängen an der Dokumentnummer. Eine eigene Kennung hat Paperless nicht,
  deshalb vergleicht Kvit an jedem Dokument, das es führt, wann es hinzukam. Das steht auf die Millisekunde fest und zieht mit um.
- **Keine ältere Kopie.** Was dort fehlt, hielte Kvit für gelöscht und vergäße es, auch offene Rechnungen. Eine Kopie von gestern
  kennt alles bis gestern und nichts danach, etwas Gelöschtes fehlt mittendrin. Abgelehnt wird also, wenn gerade das Jüngste
  fehlt. Fehlt etwas und das Konto ist kein Superuser, gehört es vielleicht jemand anderem.
- **Haken bleiben.** In der Kopie liegt noch im Posteingang, was hier seit dem Export abgehakt wurde. Beim Wechsel übernimmt Kvit
  diesen Stand (`dokumente.ts › eingang_uebernehmen`), sonst hielte es das für zurückgelegt. Ein Lauf, der gerade mittendrin ist,
  bricht dann ab.
- **Nur Superuser.** Wer Kvit auf ein anderes Paperless zeigen lässt, könnte allen erfundene Rechnungen vorlegen. Wer es ist, merkt
  sich Kvit mit jedem Lauf (Merker `superuser`): Gilt der Token nicht mehr, kann es nicht mehr nachsehen, und genau dann muss
  ihn jemand ändern.
- **Der bisherige Token geht nur an die bisherige Adresse,** nie an eine vertippte oder fremde.
- **Die Umgebung hat das letzte Wort.** Neben dem Zugang steht, was beim Sichern in der Umgebung stand, der Token als Abdruck. Ändert
  dort jemand die Adresse, gilt alles von dort. Ändert er nur den Token, gilt der neue an der Adresse aus der App: Die in der Umgebung
  ist dann vielleicht längst überholt. Gelang damit ein Lauf, ist verworfen, was vorher in der App stand. Ohne OpenID Connect braucht schon die Anmeldung ein Paperless, das antwortet, sonst käme niemand
  mehr hinein.

## Anmeldung

Entweder OpenID Connect oder das Konto aus Paperless, nie beides (`anmeldung_konfig.ts`): Wer beim
Anbieter Gruppen verlangt, soll nicht durch die Hintertür umgangen werden.

**Warum das Konto aus Paperless und keine eigenen Passwörter?** Wer welches Dokument sieht, hängt am
Benutzernamen dort. Eigene Konten müssten ihn nachbilden, und ein vertippter Name zeigte fremde
Lohnabrechnungen. Geprüft wird mit einer Basic-Anmeldung an `/api/ui_settings/`, die in Paperless
nichts hinterlässt. Mit zweitem Faktor geht nur `/api/token/`; Paperless legt dabei ein Token an,
falls die Person noch keins hat. Fehlversuche zählt `bremse.ts`, je Name und je Adresse. Alle fünf
Minuten sieht Kvit nach, wer dort gesperrt oder gelöscht ist (`paperless_konto.ts › konten_nachziehen`).

`benutzer.oidc_sub` ist `paperless:<Nummer>` oder das `sub` vom Anbieter. Wechselt ein Haushalt den Weg,
übernimmt die Person mit demselben Benutzernamen ihre Zeile (`auth.ts › vom_anderen_weg`), und die
Sitzungen vom bisherigen Weg enden beim Start (`paperless_konto.ts › alten_weg_schliessen`).

**Wem ein Dokument gehört**, entscheidet `dokumente.ts › ist_konto_von`. Wer sich mit dem Konto aus
Paperless anmeldet, muss genau so heißen, denn „anna“ und „ANNA“ können dort zwei sein. Bei OpenID
Connect zählt die Großschreibung nicht.

## Zu zweit

- **Gesehen** gilt je Person (`gesehen`). Das Eingangs-Tag in Paperless geht weg, wenn alle,
  die „Alles“ eingestellt haben, ein Dokument abgehakt haben. Was vor ihrem Wechsel auf
  „Alles“ kam, zählt dabei nicht. Nimmt es jemand in Paperless weg, gilt es für alle als
  gesehen. Kvit merkt sich, wann und wie es das Tag selbst geändert hat: Eine Antwort von
  Paperless, die vorher losging, gilt für dieses Dokument nicht. Änderungen am Tag gehen
  einzeln nacheinander hinaus, damit sich „abhaken“ und „zurücknehmen“ nicht überholen.
- **Nach neunzig Tagen** (`dokument.neu_seit`) setzt der stündliche Lauf den Haken selbst
  (`altes_abhaken`), für jeden, bei dem etwas noch „Neu“ ist. Es ist ein gewöhnlicher Haken, das
  Eingangs-Tag geht also mit weg.
  - Gezählt wird nur, solange es jemand ansehen konnte: ab der ersten Anmeldung dieser Person, und
    ohne die Tage, an denen Kvit stand (Merker `altes_abgehakt`).
  - Die Frist beginnt neu, wenn jemand etwas in Paperless zurück in den Posteingang legt, den Haken
    zurücknimmt oder es erst jetzt sehen darf, und wenn erst jetzt etwas daran zu tun ist.
  - Was Kvit nicht lesen konnte oder als „unklar“ führt, bleibt stehen. Daran hängt auch der Alarm,
    dass Kvit nicht liest.
- Wer tippt, wartet höchstens drei Sekunden auf Paperless. Danach geht es im Hintergrund
  weiter, und was scheitert, holt der nächste Lauf nach.
- **Erledigt** gilt für den Haushalt. Nach 12 Sekunden Bedenkzeit erfahren es die anderen;
  die Mitteilung trägt dieselbe Marke (`dokument-<id>`) und ersetzt die alte.
- **Dran:** Wer die IBAN kopiert oder den GiroCode öffnet, steht eine Stunde lang bei den
  anderen als „gerade dran“. Sind es zwei zugleich, sehen es beide. Am Dokument steht nur, wer
  zuletzt dazukam, die übrigen merkt sich der Server im Speicher.
- Die erste Person bekommt alles gemeldet, jede weitere zunächst nur Offenes (`umfang`).

## Belege von vor Kvit

Kvit liest nur, was nach dem ersten Lauf dazukommt. Für alles Ältere zeigt es, was in
Paperless steht (`ablage.ts › betrag_von`): erst das Zusatzfeld „Betrag“, dann der Betrag im
Titel. Wer den alten Bestand vollständig haben will, liest ihn mit dem Lesetest
([betrieb.md](betrieb.md)) und trägt die geprüften Beträge in das Feld ein.

## Kassenbons und Styr

Ist Styr verbunden (Einkaufsliste und Vorrat, [sty-re/styr](https://github.com/sty-re/styr)), liest Kvit Kassenbons Zeile für Zeile
und räumt sie dort ein. **Kvit weiß, was auf dem Bon steht, Styr weiß, was das im Haushalt ist** und was schon im Schrank liegt.
Deshalb fragt die Seite des Belegs Styr jedes Mal, und hier steht nur, wer zuletzt eingeräumt hat. Es geht in eine Richtung: Kvit
fragt, Styr antwortet (`styr.ts`, dort `docs/kassenbon.md`).

**Erkennen** (`bons.ts › vielleicht_bon`): schmales oder sehr langes Papier, drei typische Wendungen im Text oder ein Titel wie
„Einkauf“. Lieber einmal zu oft, ob es einer ist, sagt danach die KI. Was zu überweisen ist oder was eine feste Regel gelesen hat, ist nie einer.
Verkennt Kvit einen, gibt es am Beleg „Artikel lesen“.

**Lesen** (`lesen/bon.ts`) vom **Bild**, nicht aus dem Text: Bei Thermopapier wirft die Texterkennung Spalten und Zeilen
durcheinander. Ein langer Bon geht in Streifen hinaus, die sich überlappen, denn die Claude-API verkleinerte ihn sonst auf
unleserlich (`seiten.ts › streifen_teilen`). Geprüft wird durch Nachrechnen: Alle Preise zusammen müssen die Summe ergeben, auf den
Cent. Sonst liest Kvit noch einmal. Geht es dann nicht auf, steht das am Beleg, und von selbst geschieht nichts.

- Mit hinaus gehen die Namen der Lebensmittel aus Styr, damit die Vorschläge passen. Antwortet Styr nicht, wartet der Bon bis zu
  zwei Wochen darauf, und am Beleg steht, warum: Ohne die Namen wären die Vorschläge schlecht, und zwar für immer.
- Scheitert die Claude-API, oder Styr nur an diesem einen Bon, wartet Kvit jedes Mal doppelt so lange, höchstens einen Tag, und gibt
  nach 24 Versuchen auf, das sind zwei Wochen. Das gilt auch, wenn die API das Bild ablehnt: Bei leerem Guthaben tut sie das genauso.
  Die anderen Bons sind trotzdem dran, die Mitteilung zum Beleg kommt gleich, und am Beleg steht, dass Kvit es weiter versucht.
- **Storniertes war nicht in der Tasche:** Kvit nimmt es beim passenden Artikel heraus. Ist nicht zu sagen, welcher das war, räumt es
  den Bon nicht von selbst ein.
- **Was schon gelesen ist, ersetzt nur ein neues Ergebnis,** nie ein Fehlschlag.
- Vertrauliches (`arten.ts`) geht nie hinaus, auch nicht auf „Artikel lesen“. Art und Besitzer holt Kvit dafür frisch aus Paperless.
- Bezahlt ist der Beleg damit nur, wenn er keine Rechnung ist und nichts von IBAN oder Überweisen darauf steht. Den Betrag bekommt
  er vom Bon, wenn er selbst keinen fand, in der Währung, die dort steht. Das sieht jeder Lauf nach, auch ohne Styr: Liest Kvit den
  Beleg neu und findet wieder nichts, kommt der Betrag zurück (`belege_ergaenzen()`).

**Einräumen.** Styr bekommt Laden, Tag, Artikel und Mengen, nie Preise, Titel oder das Dokument. Blumen und Tragetaschen gehen ohne
Namen mit: Dann rät Styr nichts dazu, erkennt sie aber wieder, wenn sie jemand zugeordnet hat.

- Ohne Tipp bucht Kvit nur, wenn es so eingestellt ist, und dann nur, was schon einmal jemand bestätigt hat, von einem Bon, der
  aufgeht, höchstens drei Tage alt ist und in Paperless niemandem allein gehört. Hat es schon einmal jemand zurückgenommen, nie
  wieder. Liegt vom selben Tag schon ein Bon über dieselbe Summe vor, auch nicht, egal zu welcher Uhrzeit, denn die ist am ehesten
  verlesen: Dann steht am Beleg „Vielleicht kam dieser Bon schon“, und es entscheidet ein Mensch. Ist der andere eingeräumt und sein
  Beleg gelöscht, steht das auch da.
- **Ob etwas eingeräumt ist, sagt Styr** (`laut_styr()`), wer es war, weiß nur Kvit. Es vermerkt das vor der Anfrage. Kommt keine
  Antwort, gilt es erst, wenn Styr es bestätigt, spätestens im nächsten Lauf (`bon.abgeglichen_am`). Bis dahin steht nichts davon da,
  und wer den Beleg ansieht, ändert daran nichts: Der Lauf räumt vielleicht noch von selbst ein. Weiß Kvit nicht sicher, wer es war,
  steht da nur „Ist eingeräumt.“
- **„Rückgängig“ nimmt genau das zurück, was der Tipp getan hat,** nicht, was vorher von selbst eingeräumt wurde. War der Beleg dabei
  aus „Neu“ verschwunden, steht er wieder dort.
- **Derselbe Bon noch einmal eingescannt** (Tag, Uhrzeit, Summe) „liegt schon vor“ und ruht, solange es den ersten gibt. Verschwindet
  der, entscheidet sich, wie es weitergeht (`fuer_sich()`): Ist vom ersten etwas eingeräumt, gelten dessen Nummer und Zeilen, denn so
  kennt Styr sie. Sonst steht der zweite für sich, auch wenn der erste schlechter gelesen war. Das gilt auch, wenn der erste schon
  gelöscht war, als der zweite kam: Was eingeräumt ist oder jemand zurückgenommen hat, merkt sich Kvit noch dreißig Tage nach dem
  Löschen (`aufraeumen()`).
- **Eins nach dem anderen, je Beleg** (`der_reihe_nach()`). Ist etwas eingeräumt, behalten die Zeilen ihre Nummern, auch wenn der Bon
  noch einmal gelesen wird: Sonst buchte Styr sie doppelt. Beim Zuordnen geht der Text der Zeile mit, damit eine alte Seite nicht
  die falsche trifft.
- War Styr weg, sieht der Lauf nach, ob es wieder da ist, und sagt es den offenen Seiten. Ein Seitenaufruf selbst meldet nichts, sonst
  lüden sich zwei offene Belege gegenseitig ohne Ende neu. Ob Styr weg ist oder nur mit einem Bon nicht zurechtkommt, sagt
  `kassenbon.wissen`.

**Verbinden** kann, wer auch die Verbindung zu Paperless ändern darf. Gesichert wird erst, wenn Styr mit dem Schlüssel antwortet und
Kassenbons kennt. Kvit meldet sich dabei dort an, damit sich die Verbindung auch in Styr trennen lässt. Umleitungen folgt es nicht,
und der bisherige Schlüssel geht nur an die bisherige Adresse. Was von selbst geschieht, steht in `merker` (`styr_selbst`,
`styr_liste`) und bleibt über ein neues Verbinden hinweg.

**Anklopfen** erspart das Kopieren. Unterscheiden sich die Adressen nur im Namen (`kvit.example.net`, `styr.example.net`), finden sich
beide selbst. Die eine App klopft an und gibt einen Schlüssel mit, der nur zum Verbinden taugt. In der anderen vergleicht jemand die Zahl
und tippt „Erlauben“. Das Protokoll steht in Styr (`docs/api.md`, „Anklopfen“), der Kern `lib/server/klopfen.ts` ist in Kvit, Pleje, Styr
und Vink dieselbe Datei, ebenso `lib/nachbar.ts`, `lib/server/kurz.ts` und ihre Tests. Was in Kvit anders ist:

- **Nur Styr stellt einen Schlüssel aus,** Kvit hält ihn. Styr bekommt von hier nichts, denn es fragt hier nie etwas. Der Schlüssel vom
  Anklopfen öffnet dort nur die Befehle für Kassenbons.
- **Ob die Verbindung gilt, weiß allein Styr.** Trennt dort jemand, kommt ein Wink (`DELETE /api/v1/verbund/styr`). Den kann jeder im Netz
  geben, deshalb glaubt Kvit ihm nicht, sondern fragt in Styr nach, höchstens einmal in der Sekunde (`styr_nachsehen()`). Dasselbe tut es,
  wenn jemand die Einstellungen öffnet oder zu ihnen zurückkommt. Als getrennt gilt es nur, wenn Styr selbst den Schlüssel ablehnt, nicht
  ein Proxy davor.
- **Klopft es, sagt `GET /api/v1/info` auch, bei wem** (`klopft_bei`). Mit dem Schlüssel, mit dem Styr bei Pleje klopft, klingelt es hier
  deshalb nicht, und mit einem verbrauchten auch nicht mehr.
- **Trennt jemand hier, meldet sich Kvit dort ab,** und kommt das nicht an, in der nächsten Viertelstunde noch bis zu fünfmal
  (`abmelden()`). Sonst stünde es in Styr weiter als verbunden, und der Schlüssel gälte noch. Ist Styr länger weg oder startet Kvit
  derweil neu, bleibt es so, bis dort jemand trennt oder die beiden neu anklopfen.
- **Der eigene Einmalschlüssel liegt nur im Speicher** (`klopfschluessel.ts`), wie das Klopfen selbst: Nach einem Neustart klopft man noch
  einmal.
- **Gefragt wird nur, wer es auch erlauben kann,** in der App und mit der Mitteilung. Hat dieselbe Person in Styr auf „Verbinden“ getippt,
  klingelt es auch in der Nachtruhe: Sie sitzt davor.
- Unter `/api/` ist sonst alles zu, auch für Angemeldete (`hooks.server.ts`).

## Mitteilungen

| Anlass | An wen |
|---|---|
| neues Dokument | wer „Alles“ hat; ist etwas zu tun, alle, die es sehen dürfen. Ist es schon abgehakt, niemand mehr |
| Mahnung zu etwas, das noch offen ist | alle, die es sehen dürfen |
| mehr als fünf auf einmal | eine für alle |
| Stapel im Scanner | erst, wenn vier Minuten nichts mehr kam |
| erledigt, zurückgenommen | die anderen |
| 3 Tage vor der Frist (Überweisungen über Bankfeiertage früher, und dann steht da, bis wann es noch reicht), am Tag davor, danach | alle, solange es offen ist |
| Offenes ohne Frist | einmal nach zehn Tagen |

**Wegräumen:** iOS verlangt zu jedem Push eine sichtbare Mitteilung. Ein unsichtbarer nur
zum Aufräumen geht nicht. Deshalb räumt die offene App auf (`lib/mitteilungen.ts`), und
jeder Push bringt mit, welche Dokumente noch gelten (`gilt`); alle anderen schließt der
Service Worker bei der Gelegenheit. Auch die vorige zum selben Dokument nimmt er weg, denn
gleiche Marke ersetzt auf iOS nichts. In den ersten 30 Sekunden lässt iOS das nicht zu.

**Der Tipp** öffnet den Beleg. Auf iPhone und iPad tut das iOS selbst, denn der Service Worker
nennt ihm mit `navigate` die Adresse. Über `notificationclick` geht der Tipp dort verloren,
sobald Kvit schon läuft (WebKit 268797); andere Browser nehmen diesen Weg weiter. Lag Kvit
stundenlang im Hintergrund, lässt iOS manchmal auch die Adresse fallen. Darum fragt die Seite,
wenn sie wieder nach vorn kommt, den Server (`/push/zuletzt`), was dieses Gerät seitdem bekam,
und bietet das Neueste an, das noch gilt und nicht mehr in der Mitteilungszentrale liegt
(`lib/angetippt.ts`). Der Server hält das nur im Speicher.

## Tabellen

`dokument` (was gelesen, gemeldet und erledigt ist), `gesehen`, `bon` (was auf einem Kassenbon steht), `merker`, `zugang`, dazu `benutzer`,
`benutzer_bild`, `sitzung`, `push_anmeldung`. In Paperless führt Kvit drei Zusatzfelder:
Betrag, Fällig am, Erledigt am. Antwortet es beim Eintragen nicht, holt der nächste Lauf es nach.

## Offene Seiten

`/live` meldet Änderungen, dann lädt die Seite nach (`lib/leitung.ts`, `lib/nachlader.ts`). Startet der
Server neu oder friert iOS die App ein, verbindet sie sich selbst wieder und lädt erst, wenn die Leitung
steht. Bis dahin bleibt der Stand stehen, nach fünf Sekunden mit „Keine Live-Verbindung“. Liegt die App
länger als drei Sekunden im Hintergrund, ruht die Leitung.

- **Jede Meldung trägt eine Nummer, und jede Seite kennt ihre** (`server/live.ts`). Nur was darüber
  hinausgeht, lädt noch einmal. So kostet ein eigener Haken einen Abruf statt zwei, und was die andere
  Person im selben Moment tut, trägt eine höhere und geht nicht verloren. Rahmen und Seite nennen ihre
  Nummer je für sich: Beim Blättern lädt nur die Seite, und sie kann schon unterwegs gewesen sein, als
  sich etwas änderte. Nach einem Neustart des Servers zählt ein anderer Lauf, dann lädt jede einmal.
- **Ein Nachladen nach dem anderen.** SvelteKit verwirft ein laufendes, sobald das nächste beginnt oder ein
  Schritt im Verlauf ein Blatt schließt, und meldet trotzdem, es sei fertig. `lib/still.ts` sieht deshalb nach,
  ob neue Daten da sind, wartet sonst auf das nächste oder fragt noch einmal.
  Wechselt gerade jemand die Seite, wartet es, bis er da ist.
- **Nie auf Kosten der Seite** (`lib/still.ts`, `lib/behutsam.ts`): Scheitert es, bleibt stehen, was da
  ist. SvelteKit ersetzte es sonst durch die Fehlerseite, samt der IBAN, die man gerade abschreibt.
- **Ein Haken gehört keiner Seite** (`lib/auftrag.ts`, `lib/abhaken.ts`). Welcher Beleg gemeint ist, steht
  beim Tippen fest, und er kommt auch an, wenn man gleich weitergeht. Kommt acht Sekunden lang keine
  Antwort, sagt Kvit das und sieht nach. Noch einmal schickt es nichts von selbst.
- **„Rückgängig“ nennt den Haken, den es meint** (`routes/offen/+page.server.ts`), nämlich den Zeitpunkt,
  den der Server vergab. Hat die andere Person ihn inzwischen zurückgenommen und selbst überwiesen, bleibt
  ihrer stehen, und Kvit sagt, von wem er ist. Ebenso „Doch noch offen“ am Beleg: Es meint den Haken,
  der dort gerade steht.
- **Was der Server bestätigt hat, gilt sofort,** auch wenn die frischen Daten ausbleiben: Die Zeile ist
  weg, die Summe darüber kleiner, am Beleg steht „Das ist erledigt.“, und der GiroCode ist zu. Solange
  unklar ist, ob ein Haken ankam, bleibt der GiroCode gesperrt.
