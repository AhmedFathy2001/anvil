ALTER TABLE "h2h_challenges" ADD COLUMN IF NOT EXISTS "rule" text;
--> statement-breakpoint
ALTER TABLE "h2h_challenges" ADD COLUMN IF NOT EXISTS "challenger_best" double precision;
--> statement-breakpoint
ALTER TABLE "h2h_challenges" ADD COLUMN IF NOT EXISTS "opponent_best" double precision;
--> statement-breakpoint
ALTER TABLE "h2h_challenges" ADD COLUMN IF NOT EXISTS "challenger_best_facts" text;
--> statement-breakpoint
ALTER TABLE "h2h_challenges" ADD COLUMN IF NOT EXISTS "opponent_best_facts" text;
