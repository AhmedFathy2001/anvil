CREATE TABLE IF NOT EXISTS "staff_access_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_user_id" integer REFERENCES "users"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"clan_id" integer REFERENCES "clans"("id") ON DELETE cascade,
	"player_id" integer REFERENCES "players"("id") ON DELETE cascade,
	"term" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_access_log_at_idx" ON "staff_access_log" USING btree ("at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_access_log_actor_idx" ON "staff_access_log" USING btree ("actor_user_id","at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_access_log_player_idx" ON "staff_access_log" USING btree ("player_id","at");
