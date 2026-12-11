-- Rectangular classic bingo grids (lib/gridDims): board_size stays the row count, board_cols is the
-- column count. Null = square, which is every board made before this.
ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "board_cols" integer;
-- A saved template keeps its board's shape the same way.
ALTER TABLE "event_presets" ADD COLUMN IF NOT EXISTS "board_cols" integer;
