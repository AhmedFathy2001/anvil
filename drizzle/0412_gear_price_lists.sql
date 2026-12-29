CREATE TABLE "gear_price_lists" (
	"id" serial PRIMARY KEY NOT NULL,
	"clan_id" integer NOT NULL REFERENCES "public"."hosts"("id") ON DELETE cascade,
	"event_id" integer REFERENCES "public"."events"("id") ON DELETE cascade,
	"prices" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "gear_price_lists_clan_idx" ON "gear_price_lists" ("clan_id","event_id");
