-- What Anvil Reel last said about the person's OBS: the /reel/obs setup page ticks its steps from it.
CREATE TABLE IF NOT EXISTS "reel_obs_status" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"buffer_sec" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "reel_obs_status" ADD CONSTRAINT "reel_obs_status_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
