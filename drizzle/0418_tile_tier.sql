-- A tile's own tier (a tier band key), apart from its points. NULL = read from its points, as before.
ALTER TABLE "tiles" ADD COLUMN IF NOT EXISTS "tier" text;
