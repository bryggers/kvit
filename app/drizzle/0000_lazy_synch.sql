CREATE TABLE "benutzer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"oidc_sub" text,
	"benutzername" text NOT NULL,
	"anzeigename" text NOT NULL,
	"email" text,
	"umfang" text DEFAULT 'alles' NOT NULL,
	"neu_ab" timestamp with time zone DEFAULT now() NOT NULL,
	"bild_url" text,
	"abgeglichen_am" timestamp with time zone,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"zuletzt_gesehen_am" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "benutzer_bild" (
	"benutzer_id" uuid PRIMARY KEY NOT NULL,
	"mime" text NOT NULL,
	"daten" "bytea" NOT NULL,
	"etag" text,
	"geholt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"eigen" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dokument" (
	"id" integer PRIMARY KEY NOT NULL,
	"titel" text NOT NULL,
	"absender" text,
	"art" text,
	"besitzer" text,
	"datum" date NOT NULL,
	"hinzugefuegt_am" timestamp with time zone NOT NULL,
	"dateiname" text,
	"quelle" text DEFAULT 'hochgeladen' NOT NULL,
	"eingang" boolean DEFAULT true NOT NULL,
	"stand" text DEFAULT 'wartet' NOT NULL,
	"versuche" smallint DEFAULT 0 NOT NULL,
	"kurz" text,
	"betrag" numeric(12, 2),
	"waehrung" text DEFAULT 'EUR' NOT NULL,
	"zahlweise" text,
	"aufgabe" text,
	"aufgabe_text" text,
	"faellig" date,
	"empfaenger" text,
	"iban" text,
	"bic" text,
	"zweck" text,
	"iban_vergleich" text,
	"iban_zuletzt" date,
	"doppelt_von" integer,
	"stellen" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"zweifel" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gelesen_mit" text,
	"gemeldet_am" timestamp with time zone,
	"erinnert" smallint DEFAULT 0 NOT NULL,
	"erledigt_am" timestamp with time zone,
	"erledigt_von" uuid,
	"erledigt_als" text,
	"erledigt_gemeldet" boolean DEFAULT false NOT NULL,
	"dran_von" uuid,
	"dran_seit" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gesehen" (
	"dokument_id" integer NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"am" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gesehen_dokument_id_benutzer_id_pk" PRIMARY KEY("dokument_id","benutzer_id")
);
--> statement-breakpoint
CREATE TABLE "merker" (
	"name" text PRIMARY KEY NOT NULL,
	"wert" text NOT NULL,
	"am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_anmeldung" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"endpunkt" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"geraetename" text,
	"ruhe_von" smallint,
	"ruhe_bis" smallint,
	"ruhe_verpasst" integer DEFAULT 0 NOT NULL,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL,
	"zuletzt_benutzt_am" timestamp with time zone,
	"letzter_fehler" text
);
--> statement-breakpoint
CREATE TABLE "sitzung" (
	"id" text PRIMARY KEY NOT NULL,
	"benutzer_id" uuid NOT NULL,
	"laeuft_ab_am" timestamp with time zone NOT NULL,
	"refresh_token" text,
	"angelegt_am" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "benutzer_bild" ADD CONSTRAINT "benutzer_bild_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dokument" ADD CONSTRAINT "dokument_erledigt_von_benutzer_id_fk" FOREIGN KEY ("erledigt_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dokument" ADD CONSTRAINT "dokument_dran_von_benutzer_id_fk" FOREIGN KEY ("dran_von") REFERENCES "public"."benutzer"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gesehen" ADD CONSTRAINT "gesehen_dokument_id_dokument_id_fk" FOREIGN KEY ("dokument_id") REFERENCES "public"."dokument"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gesehen" ADD CONSTRAINT "gesehen_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_anmeldung" ADD CONSTRAINT "push_anmeldung_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sitzung" ADD CONSTRAINT "sitzung_benutzer_id_benutzer_id_fk" FOREIGN KEY ("benutzer_id") REFERENCES "public"."benutzer"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "benutzer_oidc_sub_idx" ON "benutzer" USING btree ("oidc_sub");--> statement-breakpoint
CREATE INDEX "dokument_eingang_idx" ON "dokument" USING btree ("eingang");--> statement-breakpoint
CREATE INDEX "dokument_aufgabe_idx" ON "dokument" USING btree ("aufgabe");--> statement-breakpoint
CREATE INDEX "dokument_stand_idx" ON "dokument" USING btree ("stand");--> statement-breakpoint
CREATE UNIQUE INDEX "push_endpunkt_idx" ON "push_anmeldung" USING btree ("endpunkt");--> statement-breakpoint
CREATE INDEX "sitzung_benutzer_idx" ON "sitzung" USING btree ("benutzer_id");