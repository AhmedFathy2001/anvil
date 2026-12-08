-- A new notice tells its person's open notice bells straight away, on NOTIFY 'anvil_push' as
-- {"k":"notice","p":[user_id]} (push/server.ts → lib/push/hub tellNotice → {"t":"notice"}), so the
-- bell reads its count then instead of every browser polling once a minute. One trigger catches every
-- writer of user_notices. Postgres folds identical payloads within one transaction into one.
CREATE OR REPLACE FUNCTION anvil_notice_push() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('anvil_push', json_build_object('k', 'notice', 'p', json_build_array(NEW.user_id))::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS user_notices_push ON "user_notices";
--> statement-breakpoint
CREATE TRIGGER user_notices_push AFTER INSERT ON "user_notices" FOR EACH ROW EXECUTE FUNCTION anvil_notice_push();
