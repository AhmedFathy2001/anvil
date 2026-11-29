-- One OBS save, two clients: OBS tells every connected client about every save, so two RuneLite
-- clients on one PC can upload the same file. Its sha256 lets the second upload fold into the first.
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "file_hash" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "clips_user_file_idx" ON "clips" ("user_id", "file_hash");
