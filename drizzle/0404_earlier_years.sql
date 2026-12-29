-- The part of a year from before Anvil's first reading of a character, off public hiscores readings
-- (lib/earlierYear). It never changes, so it is fetched once. "body" is null when there is none.
CREATE TABLE "earlier_years" (
	"account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE cascade,
	"year" text NOT NULL,
	"first_day" text NOT NULL,
	"body" text,
	"fetched_at" text NOT NULL,
	CONSTRAINT "earlier_years_pk" PRIMARY KEY("account_id","year")
);
