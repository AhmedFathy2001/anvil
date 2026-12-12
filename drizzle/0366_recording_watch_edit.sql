-- Recordings: watched by others as their owner chooses, edited by the owner and their mods, originals always kept.
ALTER TABLE "replay_sessions" ADD COLUMN "visibility" text;--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD COLUMN "share_code" text;--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD COLUMN "clan_id" integer;--> statement-breakpoint
ALTER TABLE "replay_sessions" ADD CONSTRAINT "replay_sessions_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "replay_sessions_share_code_unique" ON "replay_sessions" USING btree ("share_code") WHERE share_code is not null;--> statement-breakpoint
ALTER TABLE "replay_sequences" ADD COLUMN "session_id" integer;--> statement-breakpoint
ALTER TABLE "replay_sequences" ADD COLUMN "made_by" integer;--> statement-breakpoint
ALTER TABLE "replay_sequences" ADD CONSTRAINT "replay_sequences_session_id_replay_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."replay_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replay_sequences" ADD CONSTRAINT "replay_sequences_made_by_users_id_fk" FOREIGN KEY ("made_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "replay_sequences_session_idx" ON "replay_sequences" USING btree ("session_id");
