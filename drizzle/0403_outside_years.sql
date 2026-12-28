-- Years of players who aren't on Anvil (lib/outsideYear), kept for a few hours so every copy of the
-- site shares one answer. Rows past expires_at are deleted as new ones are written.
CREATE TABLE "outside_years" (
	"key" text PRIMARY KEY NOT NULL,
	"body" text NOT NULL,
	"expires_at" text NOT NULL
);
