ALTER TABLE "weekly_participants" ADD COLUMN IF NOT EXISTS "gain_adjust" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "rush_death_shots" ADD COLUMN IF NOT EXISTS "removed_at" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "weekly_corrections" (
	"id" serial PRIMARY KEY NOT NULL,
	"competition_id" integer NOT NULL,
	"participant_id" integer NOT NULL,
	"kind" text NOT NULL,
	"ref" text,
	"delta" integer DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"created_by_user_id" integer,
	"created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
	"undone_at" text,
	"undone_by_user_id" integer
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_corrections" ADD CONSTRAINT "weekly_corrections_competition_id_weekly_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."weekly_competitions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_corrections" ADD CONSTRAINT "weekly_corrections_participant_id_weekly_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."weekly_participants"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_corrections" ADD CONSTRAINT "weekly_corrections_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "weekly_corrections" ADD CONSTRAINT "weekly_corrections_undone_by_user_id_users_id_fk" FOREIGN KEY ("undone_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "weekly_corrections_comp_idx" ON "weekly_corrections" USING btree ("competition_id","participant_id");
