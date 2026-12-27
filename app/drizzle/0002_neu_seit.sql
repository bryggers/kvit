-- Was schon da ist, bekommt den Tag des Updates: Die neunzig Tage beginnen damit für alles neu.
ALTER TABLE "dokument" ADD COLUMN "neu_seit" timestamp with time zone DEFAULT now() NOT NULL;
