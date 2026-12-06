-- Event chat (lib/eventChat) is on for NEW boards: the host turns it off on Settings › Chat instead of
-- having to find a switch to turn it on. Only the column default moves; every existing board keeps
-- the chat_enabled it has. A practice board is still made with it off (lib/practice).
ALTER TABLE "events" ALTER COLUMN "chat_enabled" SET DEFAULT true;
