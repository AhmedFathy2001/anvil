-- Creator spaces Anvil staff prepare for a creator and hand over with a claim link (lib/spaceHandovers).
CREATE TABLE "space_handovers" (
	"id" serial PRIMARY KEY NOT NULL,
	"clan_id" integer NOT NULL,
	"prepared_by_user_id" integer,
	"platform" text,
	"channel" text,
	"note" text,
	"token_hash" text,
	"expires_at" text,
	"status" text DEFAULT 'open' NOT NULL,
	"claimant_user_id" integer,
	"claimed_at" text,
	"decided_at" text,
	"decided_by_user_id" integer,
	"created_at" text NOT NULL
);--> statement-breakpoint
ALTER TABLE "space_handovers" ADD CONSTRAINT "space_handovers_clan_id_clans_id_fk" FOREIGN KEY ("clan_id") REFERENCES "public"."clans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_handovers" ADD CONSTRAINT "space_handovers_prepared_by_user_id_users_id_fk" FOREIGN KEY ("prepared_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_handovers" ADD CONSTRAINT "space_handovers_claimant_user_id_users_id_fk" FOREIGN KEY ("claimant_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_handovers" ADD CONSTRAINT "space_handovers_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "space_handovers_token_unique" ON "space_handovers" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "space_handovers_live_clan_unique" ON "space_handovers" USING btree ("clan_id") WHERE status in ('open', 'pending');--> statement-breakpoint
CREATE INDEX "space_handovers_status_idx" ON "space_handovers" USING btree ("status");
