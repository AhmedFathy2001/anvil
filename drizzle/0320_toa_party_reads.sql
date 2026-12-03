-- ToA Invocations-tab reads pooled per raid (lib/toaPartyReads): one row per character per raid entry,
-- pruned two days after it arrived (received_at, server-set). Additive.
CREATE TABLE IF NOT EXISTS "toa_party_reads" (
  "id" serial PRIMARY KEY NOT NULL,
  "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
  "rsn" text NOT NULL,
  "rsn_key" text NOT NULL,
  "e0" bigint NOT NULL,
  "l0" integer NOT NULL,
  "il" integer,
  "invocations" text,
  "ia" integer,
  "party" text NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "toa_party_reads_account_e0_idx" ON "toa_party_reads" USING btree ("account_id","e0");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "toa_party_reads_e0_idx" ON "toa_party_reads" USING btree ("e0");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "toa_party_reads_received_idx" ON "toa_party_reads" USING btree ("received_at");
