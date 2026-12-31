ALTER TABLE "gesehen" ADD COLUMN "nur_lokal" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Bei einem bereits abgehakten Dokument im Posteingang ist die Schreibfreigabe zum Zeitpunkt des Hakens unbekannt.
UPDATE "gesehen" SET "nur_lokal" = true
FROM "dokument" WHERE "dokument"."id" = "gesehen"."dokument_id" AND "dokument"."eingang";
