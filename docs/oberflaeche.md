# Oberfläche

Grundlage sind Apples Human Interface Guidelines, iPhone zuerst, iPad und Mac mit
Seitenleiste. Rahmen, Blätter und Wischzeile kommen aus Vink.

| Ansicht | Inhalt |
|---|---|
| **Neu** | was man selbst noch nicht abgehakt hat, nach Tagen, neunzig Tage lang. Kreis rechts oder Wischen: gesehen, mit Rückgängig |
| **Offen** | nach Frist: Überfällig, Diese Woche, Später. Daneben „Erledigt“ mit Name und Tag. Ist nichts offen, konnte Kvit aber Neues nicht lesen: „Bitte ansehen“ |
| **Ablage** | alles aus Paperless nach Monat, einzugrenzen nach Absender, Art, Jahr und Thema. Darüber, was auf den Rechnungen darin zusammenkommt. „Auswählen“ für mehrere zugleich: Themen, teilen, Papierkorb |
| **Ausgaben** | ein Jahr oder ein Monat, was regelmäßig abgeht und wohin das meiste ging |
| **Suche** | jedes Wort, auch Wortteile, in Angaben und Text, mit der Stelle, an der es steht. Auf dem Papier ist sie dann gelb |
| **Beleg** | Ausschnitt mit den gelben Stellen, was zu tun ist, Überweisung zum Kopieren, GiroCode, Angaben zum Berichtigen, auch bei Dokumenten von vor Kvit. Darunter „Mehr davon“: alles vom selben Absender und zum selben Thema. Am Kassenbon, was in den Vorrat kommt. Ab 1100 px Liste, Original und Daten nebeneinander, mit den Pfeiltasten durch die Liste |
| **Einstellungen** | was man mitbekommt, Mitteilungen und Nachtruhe je Gerät, Verbindungen und Konto. Mitteilungen und Verbindungen ändern kann nur, wer in Paperless Superuser ist |

**Anmelden** gibt es nur ohne OpenID Connect: Name und Passwort aus Paperless, danach das Feld für
den Code, wenn das Konto einen zweiten Faktor hat.

## Wie es sich anfühlt

Unter **Einstellungen › Konto** beendet **Abmelden** nur die Sitzung dieses Geräts.
**Auf allen Geräten abmelden** beendet alle Sitzungen dieses Kvit-Kontos und schaltet
seine Mitteilungen aus.

Blätter, Zeilen und Seitenwechsel sollen sich verhalten wie in iOS. Dafür gibt es eigene Bausteine, die Begründung steht im
Kopf jeder Datei:

| Baustein | Wofür |
|---|---|
| `lib/zug.ts`, `lib/feder.ts`, `lib/lauf.ts` | ein Finger zieht etwas: ab wann es ein Zug ist, Tempo, Gummiband, Feder auf dem Compositor |
| `lib/dialog.ts`, `lib/blattzug.ts` | wie Blätter kommen, gehen und sich unterwegs greifen lassen |
| `lib/uebergang.ts`, `lib/ebenen.ts` | Schieben zwischen den Ebenen, die Leiste unten bleibt stehen |
| `lib/zurueck.ts`, `lib/verlauf.svelte.ts` | Zurückwischen schließt zuerst das Blatt, „‹ …“ findet die Liste wieder. Führt eine Mitteilung woandershin, gehen vorher alle Blätter zu |
| `lib/haptik.ts`, `lib/eingabe.ts` | der spürbare Tipp, die Eingabetaste |
| `lib/zeile.ts`, `lib/wo_war.ts` | die angetippte Zeile bleibt grau, jeder Bereich merkt sich zehn Minuten, wo man war |
| `lib/nachschub.svelte.ts`, `ListenEnde.svelte` | eine lange Liste kommt beim Rollen nach. Wer zurückkommt, findet sie so lang vor, wie sie war, und Frisches holt sie in einem Zug |
| `lib/fahrt.ts` | der Ausschnitt fährt in die ganze Seite auf |
| `lib/ablage.ts`, `Merkmale.svelte`, `WahlBlatt.svelte` | die Filter. Sie stehen in der Adresse, damit „zurück“ sie wiederfindet |
| `lib/eingrenzen.svelte.ts` | eine Wahl gilt sofort und steht als Kapsel da, auch wenn die Liste noch kommt. Sonst rechnete der nächste Tipp mit den alten Filtern |
| `lib/woher.ts` | wohin „‹ …“ führt und welcher Bereich leuchtet. Aus der Adresse gilt nur, was dort stehen darf |
| `lib/auswahl.svelte.ts`, `Auswahlleiste.svelte` | mehrere Dokumente auswählen, auch solche, die noch nicht geladen sind |
| `lib/hinzufuegen.svelte.ts`, `HinzufuegenBlatt.svelte` | Fotos verkleinern, Blatt für Blatt sammeln, Dateien am Mac hineinziehen |
| `Saeulen.svelte` | Beträge je Monat oder Jahr. Tippen lässt sich die ganze Spalte |
| `Formblatt.svelte`: `fragt`, `ruht`, `tippen` | nachfragen vor dem Verwerfen, mit `fragt` auch ohne Knopf rechts, „Sichern“ grau ohne Änderung, gleich mit Tastatur |
| `lib/fokus.ts`, `lib/ansage.ts`, `lib/neues.svelte.ts`, `lib/vorlesen.ts` | VoiceOver: wohin der Fokus geht, wenn eine Zeile geht, was angesagt wird, eine Zeile als ein Satz |
| `lib/auftrag.ts`, `lib/abhaken.ts` | was gerade zum Server unterwegs ist. Ein Haken gehört keiner Seite und kommt auch an, wenn man gleich weitergeht |
| `lib/still.ts`, `lib/nachlader.ts` | nachladen, eins nach dem anderen und ohne die Seite zu riskieren |
| `lib/seitenwechsel.ts` | ohne Netz steht da, was dort zuletzt stand, oder die App bleibt, wo sie ist |
| `lib/gemeint.ts` | ein Klick gilt nur dem, worauf der Finger kam, auch wenn beim Loslassen etwas anderes dort liegt |
| `lib/stelle.ts` | geht „Rückgängig“, hält es seine Stelle noch eine halbe Sekunde fest: Der zweite Tipp öffnet nicht, was darunter liegt |
| `lib/doppelklick.ts` | ein Doppelklick gilt dem, was der erste Klick traf, und eine gehaltene Taste drückt einmal |
| `lib/fallen.ts`, `lib/frist.ts` | eine Datei, die ins Fenster fällt, ersetzt die App nicht. Ein Formular wartet höchstens 15 Sekunden auf Antwort |
| `lib/neue_fassung.ts` | nach einem Update lädt der nächste Wechsel ganz neu |

Was man dabei leicht wieder kaputtmacht:

- **Haptik** gibt iOS seit 26.5 nur, wenn der Finger selbst ein Label trifft, zu dem ein `<input switch>` gehört. Aus Code
  ausgelöst bleibt es stumm. Der Schalter muss im Label liegen, sonst tut der Knopf mit VoiceOver nichts. Und das Label muss
  den Tipp überleben: Baut ihn jemand im selben Augenblick neu, ist nichts zu spüren.
- **Ansagen** nur über `ansagen()`. Ein `role="status"`, das erst mit seinem Text erscheint, bleibt in Safari stumm, und
  derselbe Text zweimal auch. Für Bänder gibt es `neues_ansagen()`: Zu hören ist nur, was dazukommt, während man liest, und
  nicht, was der Hinweis unten schon sagt. Ausnahme ist `role="alert"` für Fehler im Blatt. Es spricht immer das oberste
  offene Blatt: Was dahinter liegt, gibt es für die Vorlesestimme nicht.
- **Erst der Fokus, dann die Ansage,** sonst schnitte VoiceOver sie mit der nächsten Zeile ab. Was gleich geht oder sich
  ändert, trägt deshalb `aria-busy`, so lange wartet `ansagen()`.
- **Knöpfe, die während des Sendens ruhen,** bekommen `aria-disabled`, nicht `disabled`: Sonst verlieren sie den Fokus, und
  VoiceOver beginnt wieder oben. Der zweite Tipp muss dann im Code abgefangen sein.
- **Die Leiste steht im Dokument nach dem Inhalt.** So liest VoiceOver von oben nach unten. Ab 768 px rückt `grid-area` sie
  nach links. Die Wischknöpfe in „Neu“ und „Offen“ sind nur für den Finger (`doppelt` in `Wischzeile.svelte`), denn der Kreis
  tut dasselbe.
- **Namen für Felder:** In Blättern macht das `feldnamen` in `Formblatt.svelte` von selbst. Einen Namen, den ein Feld
  selbst mitbringt (`aria-label`), lässt es stehen.
- **Der Doppeltipp auf das, was ein Blatt öffnet,** zählt 350 ms ab dem ersten Aufsetzen (`lib/dialog.ts`). Ein Tastendruck
  dazwischen hebt ihn auf: Nach Escape gilt der erste Tipp auf die Rückfrage.
- **Eine Wischzeile mit Fokus** schließt beim Rollen erst nach zwei Bildern: WebKit rollt den Knopf bisweilen erst danach
  ins Bild. Unter dem Finger schließt schon die erste Bewegung der Seite.
- **Blätter haben `overflow: clip`,** nicht `hidden`: Sonst rollt Safari den Dialog zum Knopf mit dem Fokus, während das Blatt
  noch draußen ist, und alles kommt zu hoch herein.
- **`invalidate` ohne Netz** ersetzt die ganze Seite durch die Fehlerseite, samt dem, was in einem Blatt getippt war. Deshalb
  immer über `lib/nachladen.ts`.
- **Nach dem Warten** nichts mehr aus den Daten der Seite lesen: Sie gehören dann vielleicht schon zu einer anderen.
- **Der nächste Tipp rechnet mit dem letzten,** nicht mit dem, was die Seite gerade zeigt: An einer trägen Leitung sind ihre Daten noch die
  von davor. Das gilt für Filter, Jahre und die Pfeiltasten.
- **Unter dem Finger** wechselt nichts die Bedeutung. Zeigt derselbe Knopf nach dem Laden etwas anderes, wie auf dem Beleg,
  gehört er in ein `{#key}`: Dann verfällt das Loslassen, statt den nächsten Beleg abzuhaken. Rücken Zeilen nach,
  zählt so lange und noch 200 ms danach kein Tipp auf sie, egal, wer das ausgelöst hat: Jede Liste mit Kreisen meldet
  `nachruecken()`, was sie gleich zeigt. Solange die Maus nach einem Haken unterwegs ist oder auf dem nächsten Kreis liegt, bleiben die
  Zeilen stehen, höchstens fünf Sekunden. Sonst träfe, wer zügig untereinander abhakt, die Rechnung darunter.
- **Mit dem Finger rückt nichts,** bis 2,5 Sekunden niemand mehr einen Kreis antippt. Dann gehen alle Zeilen zusammen, auch gewischte.
  Jede für sich ging sonst genau dann, wenn jemand die nächste antippte, und dieser Tipp galt nicht. Ist keine offene mehr übrig, wartet
  auch niemand. So lange beginnt kein Nachladen (`erst_wenn()` in `lib/nachladen.ts`), denn frische Daten nähmen die Zeilen mit. Läuft
  schon eins, wenn ein Finger auf einen Kreis setzt oder wieder etwas offen dasteht, beginnt es danach von vorn (`anhalten()`). Was
  jemand anderes in der Zeit abhakt, steht noch offen da. Wer es antippt, erfährt „Das ist schon erledigt“. Hört jemand gar nicht auf,
  wird nach einer halben Minute trotzdem geladen. Auf die Maus wartet das Nachladen so lange wie die Zeilen.
- **Je Beleg geschieht eins nach dem anderen.** Wer noch einmal tippt, ehe die Antwort da ist, meint den Stand danach. Die nächste
  Anfrage dazu geht erst hinaus, wenn die davor beantwortet ist (`schicken()`). Eine Antwort ändert nur, was ihr eigener Auftrag zeigt
  (`wer` in `lib/auftrag.ts`), denn vielleicht läuft schon der nächste.
- **Was bestätigt ist, steht nicht wieder offen da.** Jede Antwort nennt die Nummer, ab der Daten sie kennen (`live_nummer()`). Trifft
  danach noch etwas Älteres ein, etwa die Liste, die beim Zurückgehen schon unterwegs war, bleibt die Zeile weg (`bestaetigt` in
  `lib/abhaken.ts`), auch wenn die Verbindung gleich danach abreißt.
- **Änderungen daran** mit vielen zufälligen Reihen gegen den nachgebauten Server prüfen:
  `REIHEN=2000 npx vitest run tests/abhaken_reihe.test.ts`. Einzelne Tests fanden die Hälfte nicht.
- **Bevor die App übernimmt,** hebt `app.html` Tipps auf Verweise und Knöpfe auf und holt sie nach, bei Knöpfen nur in den
  ersten vier Sekunden.
- **Startbilder** im Kopf der Seite ohne `device-height` ([WebKit 326500](https://bugs.webkit.org/show_bug.cgi?id=326500)).

## Farbe

Akzent ist ein Blauviolett wie Stempeltinte (`#4A42B0`, dunkel `#B3AEF5`). Orange heißt
„zu tun“, Rot „überfällig“ oder „Fehler“, Grün „stimmt“ oder „erledigt“. Ein Wort oder
Zeichen erklärt den Zustand. Gelb gibt es nur auf dem Papier, als Textmarker.

Hauptknöpfe tragen weiße Schrift auf kräftiger Stempeltinte, auch im Blatt und ohne Netz.
Bei erhöhtem Kontrast im Dunkeln kehrt sich das um. Die Wischknöpfe in „Neu“ und „Offen“
behalten weiße Schrift auf dunkler Stempeltinte. Solange ein Knopf wartet, steht graue
Schrift auf Grau. Dieselben Grautöne tragen die Lupe, der Platzhalter und das Kreuz in der Suche.

## Entscheidungen

- **Der Titel eines Bereichs steht auf der Höhe des Profilbilds,** auf Unterseiten unter „‹ …“ (`Seite.svelte`). Links oben steht in den
  Bereichen deshalb kein Knopf, „Auswählen“ steht rechts. Passt der Titel nicht neben die Knöpfe, steht er darunter.
- **Vier Bereiche und daneben ein runder Knopf für die Suche,** wie in iOS. Ein zweiter Tipp darauf springt ins Feld. Am Mac geht es mit
  den Tasten 1 bis 5 und `/`. ⌘F oder Strg+F springt zur Suche im offenen Blatt oder auf der Seite.
  Ohne Suchfeld im Blatt bleibt die Taste beim Browser. Bei Tastaturbedienung umrandet Kvit das ganze Suchfeld.
  Mit „Bewegung reduzieren“ bleiben die Zeichen der Leiste beim Drücken gleich groß.
- **Ein Filter bietet nur an, was etwas findet,** und sagt, wie viel. Ist 2026 gewählt, stehen bei den Absendern nur die mit Post aus
  2026.
- **Tags heißen in Kvit Themen.** Heißt einer wie ein Dokumenttyp, zeigt Kvit ihn nicht an, er sagt dann nichts Neues. In Paperless
  bleibt er.
- **Liegt je Monat wenig da, stehen die Dokumente unter ihrem Jahr.** Sonst wäre jede zweite Zeile eine Überschrift.
- **„Ausgaben“ ist kein Haushaltsbuch.** Es zählt, was in der Ablage liegt, und der Satz unter der Summe sagt das jedes Mal. Die Zahl
  über einer eingegrenzten Liste ist dieselbe, die dort steht.
- **Eine Säule je Monat, alle in einer Farbe.** Einen Betrag trägt nur die gewählte, sonst die höchste.
- **Beim Auswählen weicht die Leiste mit den Bereichen** der mit den Aktionen, wie in „Fotos“. „Alle“ meint auch, was noch nicht geladen
  ist, höchstens zweihundert. Ein anderer Filter leert die Auswahl: Niemand soll wegwerfen, was er nicht sieht.
- **Fotografierte Seiten gehen nie still verloren.** Das Blatt fragt, bevor es sie verwirft, und scheitert das Hochladen, geht es mit
  allen Seiten wieder auf.
- **Passt ein Dokument nach dem Berichtigen nicht mehr zum Filter,** bleibt es in der Liste daneben, solange man es ansieht.
- **Die Liste neben dem Beleg rollt nicht,** solange die Zeile zu sehen ist.
- **„Ausgaben“ beginnt mit dem jüngsten Jahr bis heute.** Ein Datum in der Zukunft ist meist verlesen.
- **Der Kreis steht rechts**, links ist das Blatt. Er hakt ohne Rückfrage ab, dafür mit
  Rückgängig. Mit dem Finger genügt noch ein Tipp auf denselben Kreis, solange die Zeile dasteht.
- **Lohn und andere vertrauliche Typen stehen nie mit Betrag** in einer Zeile oder Mitteilung.
  Unter „Angaben“ fehlt die Zeile dafür ganz: „keiner“ wäre falsch.
- **Was die andere Person erledigt hat, bleibt unter „Neu“**, mit ihrem Namen, bis man es
  selbst abhakt oder die neunzig Tage um sind.
- **Nach neunzig Tagen gilt etwas von selbst als gesehen.** Sonst sammelt sich über die Jahre alles, was
  jemand nie abhakt. Zu Überweisendes bleibt in „Offen“. Gezählt wird, seit es in „Neu“ steht, nicht
  seit es in Paperless liegt.
- **Umschalten unter „Was du mitbekommst“ hakt nichts ab.** Zurück auf „Jedes neue Dokument“ steht unter „Neu“
  wieder alles, was noch keinen Haken hat.
- **„Bitte ansehen“ bleibt in „Neu“, bis es jemand tut.** Das konnte Kvit nicht lesen, oder es weiß nicht,
  ob etwas zu überweisen ist. In „Offen“ steht es nicht, nach neunzig Tagen wäre es also ganz weg.
- **„Nur lesen“** steht unter den Angaben auf dem Beleg. Was nur Paperless ändern kann,
  steht als Text ohne Pfeil da. Bei Belegen, die Kvit führt, lassen sich Betrag und Fälligkeit
  weiter in Kvit berichtigen. Hinzufügen und Papierkorb entfallen. Bei der Mehrfachauswahl bleibt Teilen.
- **Belege von vor Kvit** zeigen den Betrag aus dem Feld „Betrag“ in Paperless, sonst den aus
  dem Titel, in seiner Währung. Gibt es keinen, bleibt die Zeile weg. „fehlt“ steht nur dort,
  wo man den Betrag durch Antippen nachtragen kann.
- **Der Link nach Paperless geht vom Home-Bildschirm aus an Safari** (`onclick={nach_safari}`,
  `lib/nach_safari.ts`). iOS öffnete ihn sonst in einem Fenster innerhalb von Kvit, ohne die
  Anmeldung aus Safari. Direkt in eine andere App vom Home-Bildschirm führt in iOS kein Link.
- **Verschluckt iOS den Tipp auf eine Mitteilung, springt Kvit nicht von selbst.** Angetippt und
  weggewischt sieht für die App gleich aus. Sie bietet den Beleg deshalb unten an: „Zuletzt
  gemeldet: …“ (`lib/angetippt.ts`).
- **Am Kassenbon steht der Name aus Styr oben und darunter, was gedruckt ist.** So lässt sich beides vergleichen. „Vermutet“ trägt
  eine Zeile nur, wenn daneben Bekanntes steht. Ist alles vermutet, sagt es der Satz darunter einmal. Orange ist nur, wo die Menge
  fehlt.
- **„Einräumen“ und wer es war stehen gleich da,** auch wenn Styr noch nicht geantwortet hat: Kvit weiß es vom letzten Mal. Sonst
  rutschte der Knopf erst unter den Finger. Nach dem Tippen ruht er, bis die neue Liste da ist.
- **Geht beim Einräumen etwas von der Einkaufsliste, das der Vorrat nicht führt,** steht das unter der Liste. Sonst wundert man sich,
  wo das Brot blieb.
- **Was Styr nicht führt, bleibt liegen,** bis jemand auf das Plus tippt. Das Plus lässt sich zurücknehmen wie jeder Haken.
- **Unter „Gefunden“ steht die Adresse von Styr,** nicht wozu es gut ist: Unter einer geteilten Domain könnte dort jemand Fremdes wohnen.
  Darunter und in der Frage, wenn Styr klopft, steht auch, dass das Bild des Bons an Claude geht. Wer verbindet, stimmt dem zu.
- Belege liegen nicht auf dem Gerät: kein Zwischenspeicher im Service Worker.
