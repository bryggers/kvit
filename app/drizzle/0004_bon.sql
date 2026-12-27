CREATE TABLE "bon" (
	"dokument_id" integer PRIMARY KEY NOT NULL,
	"stand" text NOT NULL,
	"versuche" smallint DEFAULT 0 NOT NULL,
	"versucht_am" timestamp with time zone DEFAULT now() NOT NULL,
	"gefragt" boolean DEFAULT false NOT NULL,
	"laden" text,
	"tag" date,
	"uhrzeit" text,
	"summe" numeric(12, 2),
	"waehrung" text,
	"stimmt" boolean DEFAULT false NOT NULL,
	"storno_offen" boolean DEFAULT false NOT NULL,
	"bezahlt" boolean DEFAULT false NOT NULL,
	"posten" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"doppelt_von" integer,
	"nummer" integer,
	"bereit" smallint DEFAULT 0 NOT NULL,
	"abgeglichen_am" timestamp with time zone,
	"von_selbst" boolean DEFAULT true NOT NULL,
	"eingeraeumt" boolean DEFAULT false NOT NULL,
	"eingeraeumt_am" timestamp with time zone,
	"eingeraeumt_von" uuid,
	"geloescht_am" timestamp with time zone,
	"besitzer" text
);
--> statement-breakpoint
ALTER TABLE "bon" ADD CONSTRAINT "bon_eingeraeumt_von_benutzer_id_fk" FOREIGN KEY ("eingeraeumt_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;