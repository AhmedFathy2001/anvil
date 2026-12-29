-- Anvil staff's own notes about a clan or a person (lib/staffNotes, /staff). Never in clan_audit_log:
-- a clan's own staff read that.
CREATE TABLE "staff_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"clan_id" integer REFERENCES "hosts"("id") ON DELETE cascade,
	"player_id" integer REFERENCES "players"("id") ON DELETE cascade,
	"author_user_id" integer REFERENCES "users"("id") ON DELETE set null,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_notes_one_target" CHECK (("staff_notes"."clan_id" is null) <> ("staff_notes"."player_id" is null))
);
--> statement-breakpoint
CREATE INDEX "staff_notes_clan_idx" ON "staff_notes" USING btree ("clan_id","id");
--> statement-breakpoint
CREATE INDEX "staff_notes_player_idx" ON "staff_notes" USING btree ("player_id","id");
