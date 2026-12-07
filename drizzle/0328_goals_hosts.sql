-- Goals boards (lib/goalBoards): one hidden host per RS character, kind = 'goals'. Its boards belong
-- to whoever has that character verified, so the boards follow the character, not a login.
ALTER TABLE "clans" ADD COLUMN "goals_account_id" integer;--> statement-breakpoint
ALTER TABLE "clans" ADD CONSTRAINT "clans_goals_account_id_accounts_id_fk" FOREIGN KEY ("goals_account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clans_goals_account_unique" ON "clans" USING btree ("goals_account_id") WHERE goals_account_id is not null;
