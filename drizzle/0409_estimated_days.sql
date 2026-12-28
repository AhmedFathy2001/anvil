-- Days that hold only a share of a late reading (lib/catchUp): they keep a streak, never grow one.
ALTER TABLE "member_daily_stats" ADD COLUMN "estimated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- A day written after it was over is one of those; an ordinary day is only ever written while it lasts.
UPDATE "member_daily_stats" SET "estimated" = true WHERE left("updated_at", 10) > "day" AND ("xp_gained" > 0 OR "ehb_milli_gained" > 0 OR "ehp_milli_gained" > 0);
