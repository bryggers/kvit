ALTER TABLE "benutzer" ADD COLUMN "alles_ab" timestamp with time zone;
--> statement-breakpoint
-- Wer zurück auf „Jedes neue Dokument“ schaltete, bei dem rückte `neu_ab` bisher auf diesen Augenblick, und alles davor verschwand aus „Neu“. Die erste Person bekam von Anfang an alles, bei ihr kommt es zurück.
UPDATE "benutzer" SET "neu_ab" = 'epoch' WHERE "neu_ab" <> "angelegt_am" AND "angelegt_am" = (SELECT min("angelegt_am") FROM "benutzer");
--> statement-breakpoint
-- Wer gerade nur Offenes bekommt, aber schon einmal alles bekam, schaltet beim nächsten Mal zurück und fängt nicht neu an.
UPDATE "benutzer" SET "alles_ab" = "neu_ab" WHERE "umfang" = 'offen' AND "neu_ab" <> "angelegt_am";
