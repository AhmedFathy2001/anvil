-- Game modes (lib/gameModes): battleship, territory war and elimination. Each runs off a rules key on
-- the event; these tables hold what happens while one is played. All cascade with their event.
CREATE TABLE IF NOT EXISTS "game_mode_suggestions" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "subject" text NOT NULL,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "created_at" text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "game_mode_suggestions_unique" ON "game_mode_suggestions" ("team_id","kind","subject","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_mode_suggestions_event_idx" ON "game_mode_suggestions" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "game_mode_choices" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "subject" text NOT NULL,
  "chosen_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "auto" boolean DEFAULT false NOT NULL,
  "chosen_at" text NOT NULL,
  "resolved_at" text
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "game_mode_choices_unique" ON "game_mode_choices" ("team_id","kind","subject");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_mode_choices_event_idx" ON "game_mode_choices" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "battleship_fleets" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "ships" jsonb NOT NULL,
  "placed_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "random" boolean DEFAULT false NOT NULL,
  "placed_at" text NOT NULL,
  "locked_at" text
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "battleship_fleets_team_unique" ON "battleship_fleets" ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "battleship_fleets_event_idx" ON "battleship_fleets" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "battleship_shots" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "shooter_team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "target_team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "tile_id" integer NOT NULL REFERENCES "tiles"("id") ON DELETE cascade,
  "cell" integer NOT NULL,
  "result" text NOT NULL,
  "via" text DEFAULT 'shot' NOT NULL,
  "fired_at" text NOT NULL,
  "repaired_at" text
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "battleship_shots_unique" ON "battleship_shots" ("shooter_team_id","target_team_id","cell","via");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "battleship_shots_event_idx" ON "battleship_shots" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "territory_homes" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "region_key" text NOT NULL,
  "picked_by_user_id" integer REFERENCES "users"("id") ON DELETE set null,
  "picked_at" text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "territory_homes_team_unique" ON "territory_homes" ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "territory_homes_region_unique" ON "territory_homes" ("event_id","region_key");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "territory_holds" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "region_key" text NOT NULL,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "from_at" text NOT NULL,
  "to_at" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "territory_holds_event_idx" ON "territory_holds" ("event_id","region_key");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "elimination_cuts" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "round" integer NOT NULL,
  "place" integer NOT NULL,
  "cut_at" text NOT NULL,
  "undone_at" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "elimination_cuts_event_idx" ON "elimination_cuts" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "elimination_moves" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "participant_id" integer NOT NULL REFERENCES "event_participants"("id") ON DELETE cascade,
  "from_team_id" integer REFERENCES "teams"("id") ON DELETE set null,
  "to_team_id" integer REFERENCES "teams"("id") ON DELETE set null,
  "round" integer NOT NULL,
  "moved_at" text NOT NULL,
  "undone_at" text
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "elimination_moves_event_idx" ON "elimination_moves" ("event_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "game_mode_log" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "kind" text NOT NULL,
  "team_id" integer REFERENCES "teams"("id") ON DELETE set null,
  "other_team_id" integer REFERENCES "teams"("id") ON DELETE set null,
  "tile_id" integer REFERENCES "tiles"("id") ON DELETE set null,
  "subject" text,
  "text" text NOT NULL,
  "at" text NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_mode_log_event_idx" ON "game_mode_log" ("event_id","at");
