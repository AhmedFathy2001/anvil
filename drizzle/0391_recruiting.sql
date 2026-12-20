-- Recruiting (lib/recruitRules, lib/recruit): which account types a clan takes, the questions it asks,
-- and players' requests to join (not clan_join_requests, which asks for a guest seat).
ALTER TABLE "clans" ADD COLUMN IF NOT EXISTS "welcome_types" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "clans" ADD COLUMN IF NOT EXISTS "join_questions" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clan_recruit_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"clan_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"user_id" integer,
	"account_id" integer,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"staff_reply" text,
	"replied_at" text,
	"decided_at" text,
	"decided_by_user_id" integer,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clan_recruit_requests" ADD CONSTRAINT "clan_recruit_requests_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clan_recruit_requests" ADD CONSTRAINT "clan_recruit_requests_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clan_recruit_requests" ADD CONSTRAINT "clan_recruit_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clan_recruit_requests" ADD CONSTRAINT "clan_recruit_requests_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "clan_recruit_requests" ADD CONSTRAINT "clan_recruit_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "clan_recruit_requests_open_unique" ON "clan_recruit_requests" USING btree ("clan_id","player_id") WHERE status = 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_recruit_requests_clan_status_idx" ON "clan_recruit_requests" USING btree ("clan_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clan_recruit_requests_player_idx" ON "clan_recruit_requests" USING btree ("player_id");
