-- Getting into a clan, one row per character per clan (lib/joining): who on staff has them, whether
-- they were invited in game, and what they were told. The asks and trials themselves stay where they are.
CREATE TABLE "clan_joining" (
	"clan_id" integer NOT NULL REFERENCES "public"."clan_details"("host_id") ON DELETE cascade,
	"account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
	"taken_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
	"reminded_at" timestamp with time zone,
	"invited_at" timestamp with time zone,
	"invited_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
	"online_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"retry_ok" boolean DEFAULT false NOT NULL,
	CONSTRAINT "clan_joining_clan_id_account_id_pk" PRIMARY KEY("clan_id","account_id")
);
--> statement-breakpoint
ALTER TABLE "clan_trials" ADD COLUMN "updated_at" timestamp with time zone;
