-- A start that waits for everyone's starting stats (lib/weeklyStart, lib/eventLifecycle): the time it
-- was first due, while it is held. Null when not held. The start is pushed a little ahead each minute
-- meanwhile, exactly like the team-readiness hold, and gives up waiting five minutes after this.
ALTER TABLE "events" ADD COLUMN "start_lines_held_from" text;--> statement-breakpoint
ALTER TABLE "weekly_competitions" ADD COLUMN "start_held_from" text;
