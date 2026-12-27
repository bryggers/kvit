CREATE TABLE "zugang" (
	"dienst" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"schluessel" text NOT NULL,
	"link" text,
	"umgebung" jsonb,
	"angelegt_von" uuid,
	"geaendert_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "zugang" ADD CONSTRAINT "zugang_angelegt_von_benutzer_id_fk" FOREIGN KEY ("angelegt_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;