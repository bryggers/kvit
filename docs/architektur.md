# Architektur

## Der Weg eines Dokuments

Ein Lauf je Minute (`lib/server/takt.ts › lauf`):

1. **Aufnehmen** (`dokumente.ts › aufnehmen`): Was hat Paperless seit dem letzten bekannten
   Dokument dazubekommen? Der Stand steht im Merker `letztes_dokument`. War eine Seite weg,
   holt der nächste Lauf alles nach. Beim allerersten Lauf gilt alles Vorhandene als bekannt
   (Merker `erstes_dokument`); nur was dort noch im Posteingang liegt, kommt still dazu.
   Zurück sieht Kvit immer eine Stunde: Lesen in Paperless zwei zugleich ein, taucht die
   kleinere Nummer manchmal erst nach der größeren auf.
2. **Register** (siehe „Der ganze Bestand“): was sich an irgendeinem Dokument geändert hat.
3. **Nachziehen**: Titel, Absender, Art, Datum, Besitzer und Eingangs-Tag, falls sie jemand in
   Paperless geändert hat. Jede Minute für alles, was frisch oder offen ist, im Eingang liegt
   oder sich laut Register geändert hat, einmal in der Stunde für jedes Dokument, das Kvit
   führt: Nimmt jemand einen alten Beleg in Paperless für sich, sieht ihn die andere Person
   auch hier nicht mehr. Im Schreibmodus fragt Kvit vor dem Löschen nach jedem Beleg einzeln.
   Im Lesemodus gleicht es alle lokalen Belege mit dem Register ab. Fehlt einer, kann er gelöscht oder seine
   Freigabe entzogen sein. Kvit blendet ihn aus (`dokument.fehlt`), auch nach einem Neustart. Lesen und
   Mitteilungen ruhen. Kommt er wieder, gelten sein aktueller Besitzer und die bisherigen Haken.
4. **Lesen** (`lesen/`): erst wenn die KI von Paperless ihren Titel gesetzt hat (Aufgaben
   `apply_ai_suggestions`), höchstens 15 Minuten nach dem Ablegen.
5. **Kassenbons** (`bons.ts`), nur wenn Styr verbunden ist: siehe unten.
6. **Melden** (`melden.ts`).

Klemmt ein Schritt, laufen die anderen trotzdem. Klemmt ein einzelnes Dokument, zählt das als
Versuch, und die übrigen kommen dran. Ist Paperless ganz weg, zählt nichts, und der nächste Lauf
macht dort weiter.

Nach zehn Versuchen kommt die Mitteilung ohne Einzelheiten. Aufgegeben ist das Dokument damit
nicht: War die KI gestört oder das Guthaben leer, versucht Kvit es nach 1, 2, 4 und 8 Stunden
und dann täglich wieder, zwei Wochen lang, danach einmal in der Woche, solange es niemand
abgehakt hat, 90 Tage lang. Nach einem Neustart gleich, und auch, sobald die KI nach einer
Störung wieder liest. Stellt sich dabei heraus, dass etwas zu tun ist, kommt eine neue
Mitteilung.

**Warum nachfragen statt Webhook?** Ein Webhook geht verloren, wenn Kvit gerade neu
startet. Die Nachfrage kostet eine kleine Anfrage je Minute und verliert nichts.

## Lesen

Zuerst gelten die festen Sätze aus `regeln.ts`. Danach entscheidet `ki_konfig.ts` über den Weg.

- Mit KI gehen Text oder Bonbilder über `ki_anfrage.ts` an genau einen Anbieter. Claude, OpenAI und
  eigene Server antworten nach demselben Schema. Kvit prüft die Antwort mit Zod.
- Ohne KI liest `struktur.ts` das Original aus Paperless. `erechnung.ts` kennt die Felder für die
  Zahlungsanweisung im XML. `girocode.ts` liest den EPC-Code aus dem Seitenbild. Bei mehreren
  widersprüchlichen Zahlungsanweisungen entsteht keine Aufgabe. Für beide Wege prüft `pruefen.ts`
  unter anderem auf Lastschrift, schon bezahlte und alte Rechnungen.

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
  Kopie sehen. Was schon zu überweisen ist, wird beim Lesen nicht nachträglich zur Kopie.
  Sehen dieselbe Rechnung auf einmal alle, wird die, die nur einer Person gehört, zur Kopie
  davon. Kommt sie mit zwei verschiedenen Bankverbindungen, bleiben beide stehen.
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
dem der Beleg kam. Abgehakt bleibt abgehakt. Steht in Paperless „Erledigt am“, gilt das auch
für eine Aufgabe, die Kvit erst beim erneuten Lesen erkennt. Was jemand berichtigt, während
Kvit noch liest, gilt mehr als das Gelesene. Was jemand selbst unter „Offen“ gestellt hat,
nimmt kein Lesen dort wieder weg (`von_hand`), und was Kvit dorthin gestellt hat, nur eines,
das etwas Sicheres findet (`dokumente.ts › sichern`).

**Fundstellen** (`seiten.ts`): Aus der durchsuchbaren PDF-Fassung von Paperless zeichnet
pdf.js die Seiten und liefert die Textläufe mit Lage. Gesucht wird ohne Leerraum, weil
Texterkennung und PDF ihn verschieden setzen.

## Fremde Bestände

Dokumenttypen heißen in jedem Paperless anders. `arten.ts` kennt die üblichen Namen für Rechnungen,
Belege, Briefe, Verträge und Lohn, auf Deutsch und Englisch, und immer nur ganze Namen. Daran hängt,
was unter „Ausgaben“ zählt, was ohne KI „bitte ansehen“ heißt und was vertraulich ist. Zusatzfelder
heißen, wie die Umgebung sagt; ein gleichnamiges von anderer Art fasst Kvit nicht an
(`paperless.ts › feld_nummer`).

## Verbindung zu Paperless

Adresse und Token stehen in der Tabelle `zugang`, sonst gilt die Umgebung (`zugang.ts`). In den Einstellungen ändert sie
`einrichten.ts`:

- **Nur derselbe Bestand.** Haken, Fristen und „erledigt“ hängen an der Dokumentnummer. Eine eigene Kennung hat Paperless nicht,
  deshalb vergleicht Kvit an jedem Dokument, das es führt, wann es hinzukam. Das steht auf die Millisekunde fest und zieht mit um.
- **Keine ältere Kopie.** Was dort fehlt, hielte Kvit für gelöscht und vergäße es, auch offene Rechnungen. Eine Kopie von gestern
  kennt alles bis gestern und nichts danach, etwas Gelöschtes fehlt mittendrin. Abgelehnt wird also, wenn gerade das Jüngste
  fehlt. Bei einem Konto ohne Superuser-Rechte können auch Lesefreigaben fehlen. Was schon vor dem Wechsel fehlte, muss auch danach nicht da sein.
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
falls die Person noch keins hat. Fehlversuche zählt `bremse.ts`, je Name und
Adresse (5), je Adresse (20) und je Name von überall (50): Sonst sperrte, wer den Namen kennt, die Person aus. Alle fünf
Minuten sieht Kvit nach, wer dort gesperrt oder gelöscht ist (`paperless_konto.ts › konten_nachziehen`).

`benutzer.oidc_sub` ist `paperless:<Nummer>` oder das `sub` vom Anbieter. Wechselt ein Haushalt den Weg,
übernimmt die Person mit demselben Benutzernamen ihre Zeile (`auth.ts › vom_anderen_weg`), und die
Sitzungen vom bisherigen Weg enden beim Start (`paperless_konto.ts › alten_weg_schliessen`).

**Wem ein Dokument gehört**, entscheidet `dokumente.ts › ist_konto_von`. Wer sich mit dem Konto aus
Paperless anmeldet, muss genau so heißen, denn „anna“ und „ANNA“ können dort zwei sein. Bei OpenID
Connect zählt die Großschreibung nicht.

## Zu zweit

- **Gesehen** gilt je Person (`gesehen`). Das Eingangs-Tag in Paperless geht weg, wenn alle,
  die „Alles“ eingestellt haben, ein Dokument abgehakt haben. Gewartet wird nur auf das, was
  bei ihnen unter „Neu“ steht. Ist das Tag schon weg, bringt Umschalten es nicht zurück.
  Nimmt es jemand in Paperless weg, gilt es für alle als gesehen. Kvit merkt sich, wie es das
  Tag selbst geändert hat, bis es dort angekommen ist: Paperless tut das hinter seiner
  Warteschlange, und liest es gerade einen Stapel ein, steht das alte Tag noch minutenlang da.
  Erst danach heißt ein Unterschied, dass es jemand in Paperless war. Änderungen am Tag gehen
  einzeln nacheinander hinaus, damit sich „abhaken“ und „zurücknehmen“ nicht überholen.
  Im Lesemodus bleibt der Haken lokal. Der automatische Abgleich lässt das Eingangs-Tag auch
  nach einer Schreibfreigabe in Ruhe. Wer den Haken zurücknimmt und erneut setzt, entscheidet neu.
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
- **Was man mitbekommt** (`umfang`): Die erste Person bekommt alles gemeldet, jede weitere
  zunächst nur Offenes. Umschalten hakt nichts ab (`umfang.ts`). Zurück auf „Alles“ steht unter
  „Neu“ wieder, was noch keinen Haken hat, auch was inzwischen kam. Nur beim ersten Mal zählt,
  was keine Aufgabe hat, erst ab diesem Augenblick (`benutzer.alles_ab`). Sonst stünde da jeder
  Brief seit der ersten Anmeldung (`benutzer.neu_ab`).

## Belege von vor Kvit

Kvit liest nur, was nach dem ersten Lauf dazukommt. Für alles Ältere zeigt es, was in
Paperless steht (`register.ts › betrag_von`): erst das Zusatzfeld „Betrag“, dann der Betrag im
Titel. Wer den alten Bestand vollständig haben will, liest ihn mit dem Lesetest
([betrieb.md](betrieb.md)) und trägt die geprüften Beträge in das Feld ein.

Berichtigen, Themen und Papierkorb gehen bei jedem Dokument (`bearbeiten.ts`). Führt Kvit es nicht selbst, schreibt es gleich nach
Paperless, und klappt das nicht, steht da, warum. Tags und Zusatzfelder nimmt Paperless nur als ganze Liste an, Kvit liest sie deshalb
unmittelbar davor frisch und schickt die übrigen unverändert mit. Ändern in Kvit zwei Personen dasselbe Dokument, kommt eine nach der
anderen dran. Ändert jemand genau dazwischen in Paperless selbst etwas an derselben Liste, gilt, was zuletzt ankommt. Der Weg für viele auf
einmal (`bulk_edit`) ändert zwar einzelne, wartet dort aber hinter der KI, und so lange stünde in Kvit noch das Alte. Solange die KI an
einem Dokument arbeitet, fasst Kvit es nicht an: Sonst wären ihre Tags weg, oder ihr Titel ersetzte den eben eingetragenen.

Einen Betrag löschen geht nur, wenn er nicht auch im Titel steht. Von dort käme er gleich wieder, und Kvit sagt das. Zu Vertraulichem
steht in den Angaben keiner, dort lässt er sich deshalb auch nicht ändern: Sonst überschriebe jemand den richtigen, ohne es zu wissen.

## Der ganze Bestand

**Das Register** (`register.ts`) hält von jedem Dokument die Angaben im Speicher, nicht den Text. Damit zählt, begrenzt und summiert
Kvit sofort, und die Ablage steht auch da, wenn Paperless gerade nicht antwortet. Nur gleich nach einem Neustart von Kvit nicht: Dann
sagt sie das und füllt sich von selbst, sobald es wieder da ist. Zweitausend Dokumente sind in einer halben Sekunde geladen. Aktuell
hält es der Lauf:

- Im Lesemodus lädt Kvit jede Minute die Angaben aller Dokumente. Freigaben können wechseln, ohne dass
  sich Anzahl oder Änderungsdatum ändern. Dieselbe Liste dient dem Abgleich mit den lokalen Belegen.
- Im Schreibmodus fragt Kvit jede Minute nach dem zuletzt Geänderten. Stimmt danach die Zahl der Dokumente nicht, lädt es alles neu.
  Alle fünf Minuten lädt es ohnehin alles: Wer in Paperless viele Dokumente auf einmal ändert, hinterlässt an ihnen keinen neuen
  Zeitpunkt. Dauert das Laden lang, macht Kvit es seltener.
- Was Kvit selbst ändert, steht sofort darin. Beträge, die es gelesen oder jemand berichtigt hat, kommen aus der eigenen Tabelle: In
  Paperless trägt sie erst die Warteschlange ein. Fand Kvit selbst keinen, gilt überall der aus Paperless (`betrag_hier`), nur für
  Überweisung und GiroCode nicht.

Eine Tabelle dafür gibt es nicht. Paperless bleibt der Bestand, und nach einem Neustart ist das Register beim ersten Aufruf wieder da.

**Wer was sieht**, entscheidet eine Stelle (`sichtbare`). Alles andere bekommt nur, was davon übrig bleibt, auch die Auswahl der
Absender und Themen: Schon ein Name kann verraten, was jemand für sich ablegt.

**Die Suche** (`suche.ts`) verlangt jedes Wort, egal wo: Absender, Titel, Art, Thema, Jahr, Tag, Betrag aus dem Register, dazu der
Text. Den kennt nur Paperless. Kvit fragt dort je Wort einmal nach allen Nummern und rechnet den Rest selbst. Die alte Fassung 9 der
Schnittstelle nennt sie in einer Antwort, Fassung 10 nicht mehr; kennt Paperless Fassung 9 nicht, geht es über die neue, nur
langsamer. Fehlt die Antwort, sucht Kvit in den Angaben und sagt es dazu. Aus Vertraulichem steht nie ein Stück Text in der Liste.
Mehr als acht Worte zählen nicht. Was kürzer ist als drei Buchstaben, steht in fast jedem Text, mitten in anderen Wörtern: Danach fragt
Kvit dort nur, wenn ein längeres Wort dabei ist. Sonst bleibt der Text außen vor, und die Seite sagt das.

**Die Ausgaben** (`ausgaben.ts`) sind addiert, was auf Rechnungen und Belegen steht, jede Zahlung einmal. Kvit geht dafür in vier
Schritten vor, und jeder baut auf dem davor auf:

1. Dieselbe Rechnung per Mail und mit der Post zählt einmal, ebenso Rechnung und Quittung vom selben Absender.
2. Eine Mahnung wiederholt nur die Rechnung. Kommt eine Gebühr dazu, gilt der höhere Betrag.
3. Der Beleg von PayPal und die Rechnung des Ladens über denselben Betrag sind eine Zahlung, auch wenn erst die Mahnung bezahlt ist.
   Fangen beide Namen gleich an, dürfen drei Wochen dazwischenliegen (`selber_name`). Heißt der Laden auf seiner Rechnung anders, sind es
   drei Tage, und die beiden müssen auch sonst zusammengehören: Passt nur hin und wieder einer von Dutzenden, kosten zwei Abos bloß dasselbe.
   Für eine Rückzahlung genügt das nur, wenn schon der Kauf so zusammengehörte: Zwei Läden erstatten manchmal zufällig dasselbe.
   Es zählt die Rechnung. Gibt es nur den Beleg, steht der Laden im Titel (`empfaenger_im_titel`).
4. Eine Rückzahlung geht vom Kauf ab. Liegt der nicht hier, zählt sie nicht: Sonst machte sie alles andere billiger.

- Stehen in zwei Titeln Rechnungsnummern, entscheiden sie, noch vor dem Betrag (`nummern_vergleichen`), Bestellnummern ebenso. Die Nummer des
  Kunden zählt nicht, sie steht auf jeder Rechnung. „Gutschrift 8801 zu Rechnung 7702“ meint 7702 (`bezug`). Ohne Nummern bleibt es eine begründete
  Vermutung: Zwei gleiche Käufe am selben Tag hält Kvit dann für einen.
- Angebote, Bescheide und Verträge zählen nicht. Andere Währungen stehen daneben und sind nicht eingerechnet.
- Was zusammengehört, sucht Kvit immer über alle Jahre. Erst danach zählt, was in dem gewählten liegt.

**Regelmäßig** ist, was vom selben Empfänger mindestens viermal im selben Abstand und in ähnlicher Höhe kam, halbjährlich und jährlich
dreimal. Fehlt hin und wieder eins, weil es niemand abgelegt hat, macht das nichts. Wer bei einem Laden alles Mögliche kauft, hat dort kein Abo, auch wenn vier
Beträge zufällig in eine Reihe passen (`verlaesslich`).

**Hinzufügen** (`hinzufuegen.ts`): Fotos kommen schon verkleinert vom Gerät, alle zusammen werden ein PDF (`jpeg_pdf.ts`), jedes PDF
bleibt eins für sich. Paperless schreibt Hochgeladenes dem Konto zu, dessen Token Kvit benutzt, und dann sähe es niemand sonst. Kvit
merkt sich deshalb die Aufgabe (Merker `hochgeladen`) und gibt das Dokument frei, sobald es eingelesen ist. Nach dem Besitzer allein
ginge es nicht: In manchem Haushalt gehört der Token einer Person, und deren eigene Dokumente darf Kvit nicht freigeben. Bis dahin
nimmt der Lauf nichts auf, was diesem Konto gehört, und merkt sich die Nummern (Merker `zurueckgestellt`). Freigegeben wird nur, was dann
noch diesem Konto gehört: Gibt eine Regel in Paperless Neues gleich jemandem, bleibt es dabei. Jeder Auftrag steht für sich. Klemmt einer,
sind die anderen trotzdem dran, und nach einem Tag gibt Kvit ihn auf und sagt es. Nur wenn Paperless überhaupt nicht antwortet, wartet er
weiter.

**Papierkorb** (`papierkorb.ts`): Zwölf Sekunden lang ist das Dokument nur in Kvit weg, in Paperless noch nicht. „Rückgängig“ ist dann
ein Handgriff, und Haken und Frist hängen noch daran. So lange ruht es: Kvit liest es nicht und meldet es nicht als neu. Was jemand auf
einmal weglegt, ist ein Auftrag. „Rückgängig“ gilt nur diesem, und er gilt nur dem Paperless, das dabei verbunden war. Danach liegt es im
Papierkorb von Paperless, und nur dort lässt es sich noch zurückholen. Startet Kvit in den zwölf Sekunden neu, ist nichts geschehen. Was
noch zu überweisen ist, lässt sich nicht wegwerfen: Sonst erinnerte niemand mehr daran.

## Kassenbons und Styr

Ist Styr verbunden (Einkaufsliste und Vorrat, [sty-re/styr](https://github.com/sty-re/styr)), liest Kvit Kassenbons Zeile für Zeile
und räumt sie dort ein. **Kvit weiß, was auf dem Bon steht, Styr weiß, was das im Haushalt ist** und was schon im Schrank liegt.
Deshalb fragt die Seite des Belegs Styr jedes Mal, und hier steht nur, wer zuletzt eingeräumt hat. Es geht in eine Richtung: Kvit
fragt, Styr antwortet (`styr.ts`, dort `docs/kassenbon.md`).

**Erkennen.** Mit Styr prüft `bons.ts` neue Belege und die letzten sieben Tage, außer bei `BONERKENNUNG=aus`.
Ohne Bildanbieter oder mit `KI_NUR_BONS=an` kommen automatisch nur einzelne Seiten ohne Typ oder mit Belegtyp infrage.
Für ein Bild braucht Kvit einen Bonhinweis im Titel oder Typ oder drei Textmerkmale, darunter ein Kassenmerkmal.
Bei einer IBAN genügen Titel und Typ allein nicht. Zahlungsaufforderungen bleiben außen vor.
Für kurze Supermarktbelege kann der lokale Abgleich mit weniger Merkmalen auskommen. Damit ist kein Bild freigegeben.
Bei allgemeiner Dokument-KI berücksichtigt `vielleicht_bon` auch die Seitenform.

**Text.** `lesen/bontext.ts` sucht die Endsumme und Artikel mit Preisen. Eine Mengenzeile direkt vor oder nach dem
Artikel zählt nur, wenn der Einzelpreis genau zu einer der beiden benachbarten Zeilen passt. `bon_pruefen` fasst
gleiche Artikel zusammen, prüft Stornos und rechnet die Summe in Cent nach. Bleibt ein möglicher Bon ohne Bildanbieter
unklar, bekommt er den Stand `pruefen`. Nach einer Textkorrektur hilft „Artikel lesen“. Schaltet man die Bildprüfung
ein, prüft Kvit offene Bons der letzten sieben Tage erneut. Ein früherer Tipp im lokalen Modus gibt kein Bild frei.

**Bilder.** Nur mit `BONERKENNUNG=auto`, einem eingerichteten Anbieter und unklarem Text liest `lesen/bon.ts` das Bild.
Die App für Home Assistant setzt `KI_NUR_BONS=an`. Damit sperrt `ki_konfig` Dokumentanfragen bei der Auswahl des Lesewegs
und vor dem Versand. Bei „Artikel lesen“ kann man dann auch mehrseitige Bons bestätigen. Lange Bons gehen in
überlappenden Streifen hinaus (`seiten.ts › streifen_teilen`). Geht die Summe nicht auf, fragt Kvit ein zweites Mal.
Stimmt sie danach immer noch nicht, zeigt Kvit das am Beleg und räumt nichts von selbst ein.

- Mit hinaus gehen die Namen der Lebensmittel aus Styr, damit die Vorschläge passen. Antwortet Styr nicht, wartet der Bon bis zu
  zwei Wochen darauf, und am Beleg steht, warum: Ohne die Namen wären die Vorschläge schlecht, und zwar für immer.
- Scheitert die KI, oder Styr nur an diesem einen Bon, wartet Kvit jedes Mal doppelt so lange, höchstens einen Tag, und gibt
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

**Anklopfen** erspart das Kopieren. Auf einem Rechner genügt ein gemeinsamer Hostname
oder eine IP mit den Standardports (Styr 3000, Pleje 3100, Vink 3300, Kvit 3400).
Auch getrennte Namen wie `kvit.example.net` und `styr.example.net` gehen.
Beide Adressen müssen aus den Containern erreichbar sein. Dann finden sich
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

## Home Assistant

Unter `POST /api/v1/home-assistant` fordert die Integration eine sechsstellige Zahl und einen geheimen Abrufcode an. Kvit hält Anfragen fünf Minuten im Speicher und speichert nur den Hash des Abrufcodes. Unter `/home-assistant` vergleicht ein angemeldeter Paperless-Superuser die Zahl und bestätigt per Formular. Beim einmaligen Abruf prüft Kvit die Rechte erneut und übernimmt für die Lesefreigabe die Auswahl aus dem angemeldeten Formular. Summen sind anfangs ausgeschaltet. Die Anfrage der Integration kann sie nicht einschalten. Widerruf, Neustart und Wechsel des Paperless-Zugangs beenden offene Anfragen. Eine bestehende Freigabe bleibt beim Versuch einer zweiten Einrichtung erhalten.

`GET /api/v1/homeassistant` akzeptiert ausschließlich den eigenen Bearer-Schlüssel. Die Sitzung und der Schlüssel für Styr gelten hier nicht. Der Merker `homeassistant` hält einen SHA-256-Abdruck des zufälligen Schlüssels, die Freigabe der Summen und eine Kennung der Installation. Beim Widerruf bleibt nur die Kennung. Vor dem Anlegen und Erweitern prüft Kvit die Superuser-Rechte frisch in Paperless.

`homeassistant.ts` zählt nur offene Aufgaben ohne Besitzer in der Datenbank und im Register. Fehlende, weggelegte, doppelte und vertrauliche Belege fallen heraus. Bei einer Störung oder nach fünf Minuten ohne erfolgreichen Abgleich antwortet Kvit mit HTTP 503. Ein fehlender oder ungültiger Schlüssel ergibt HTTP 401.

Die Antwort enthält `app`, `instanz_id`, den Kalendertag `heute` in Kvits Zeitzone, die Anzahlen `rechnungen` und `antworten` sowie `fristen` mit der Anzahl je Datum. `rechnungsfristen` und `antwortfristen` teilen diese Zahl für jeden Tag auf. Ein Datum ohne Treffer fehlt in der jeweiligen Gruppe. `abgleich_am` nennt den letzten erfolgreichen Abgleich mit Paperless in UTC. Ein Zeitpunkt aus der Zukunft oder ein mindestens fünf Minuten alter Stand ergibt HTTP 503. Nur bei Freigabe kommt `betraege` dazu. Darin stehen `summen` in Hundertsteln je Währung und `ohne_betrag` für offene Überweisungen ohne bekannten Betrag.

## Mitteilungen

| Anlass | An wen |
|---|---|
| neues Dokument | wer „Alles“ hat; ist etwas zu tun oder konnte Kvit es nicht lesen, alle, die es sehen dürfen. Ist es schon abgehakt, niemand mehr |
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
Betrag, Fällig am, Erledigt am. Für „Erledigt am“ zählt der Tag des in Kvit gespeicherten
Hakens. Antwortet Paperless beim Eintragen nicht, holt der nächste Lauf es nach.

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
