-- Members not on Anvil yet (lib/hiscoresMembers): a person can ask to be left out of hiscores reading.
-- Set by the clan's staff or Anvil staff on their behalf; the sweep skips the account while it is
-- unclaimed, and its readings are dropped when this is set.
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "hiscores_opt_out_at" text;
