-- gp amounts past 2,147,483,647 (a 3.3b prize pool) overflowed int4.
ALTER TABLE "events" ALTER COLUMN "signup_fee" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "guest_signup_fee" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "added_prize_pool" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "weekly_competitions" ALTER COLUMN "entry_fee" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "weekly_participants" ALTER COLUMN "fee_amount" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "signup_fees" ALTER COLUMN "amount" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "payouts" ALTER COLUMN "amount" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "clan_event_signups" ALTER COLUMN "fee_amount" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "clan_event_payouts" ALTER COLUMN "amount" SET DATA TYPE bigint;
