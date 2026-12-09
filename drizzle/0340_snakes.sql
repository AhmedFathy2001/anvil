-- Shortcuts and skulls (lib/gameModes/snakes): where each team stands on the road. Which jumps a team
-- used is kept in game_mode_log. Cascades with its event and team.
CREATE TABLE IF NOT EXISTS "snakes_teams" (
  "id" serial PRIMARY KEY NOT NULL,
  "event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE cascade,
  "team_id" integer NOT NULL REFERENCES "teams"("id") ON DELETE cascade,
  "step" integer DEFAULT 0 NOT NULL,
  "rings" integer DEFAULT 0 NOT NULL,
  "arrived_at" text NOT NULL,
  "finished_at" text,
  "place" integer,
  "last_roll" integer,
  "last_from" integer,
  "last_landed" integer,
  "last_jump_from" integer,
  "last_at" text
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "snakes_teams_team_unique" ON "snakes_teams" ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snakes_teams_event_idx" ON "snakes_teams" ("event_id");
